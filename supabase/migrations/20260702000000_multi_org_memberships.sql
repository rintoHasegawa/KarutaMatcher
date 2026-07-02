-- ============================================================
-- 多対多メンバーシップ対応（1 ユーザーが複数かるた会に所属）
-- users(org_id, role) 固定を廃止し、memberships テーブルへ移行する。
-- アクティブ org は URL パス（/o/[orgId]）で表現し、API は x-org-id ヘッダで受け取る。
-- RLS ヘルパーを memberships ベースへ置き換える。
-- ============================================================

-- 1. memberships テーブル新設（ユーザー × かるた会 × ロール）
CREATE TABLE public.memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'viewer'
    CHECK (role IN ('admin', 'master', 'editor', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, org_id)
);

CREATE INDEX idx_memberships_user_id ON public.memberships(user_id);
CREATE INDEX idx_memberships_org_id ON public.memberships(org_id);

-- 2. 既存 users(org_id, role) を memberships へバックフィル
INSERT INTO public.memberships (user_id, org_id, role)
SELECT id, org_id, role FROM public.users;

-- 3. 旧ポリシーを一旦すべて削除（新ヘルパーで作り直すため）
DROP POLICY IF EXISTS "org_select" ON organizations;
DROP POLICY IF EXISTS "org_update" ON organizations;
DROP POLICY IF EXISTS "grade_templates_select" ON grade_templates;
DROP POLICY IF EXISTS "grade_templates_insert" ON grade_templates;
DROP POLICY IF EXISTS "grade_templates_update" ON grade_templates;
DROP POLICY IF EXISTS "grade_templates_delete" ON grade_templates;
DROP POLICY IF EXISTS "grade_options_select" ON grade_options;
DROP POLICY IF EXISTS "grade_options_insert" ON grade_options;
DROP POLICY IF EXISTS "grade_options_update" ON grade_options;
DROP POLICY IF EXISTS "grade_options_delete" ON grade_options;
DROP POLICY IF EXISTS "players_select" ON players;
DROP POLICY IF EXISTS "players_insert" ON players;
DROP POLICY IF EXISTS "players_update" ON players;
DROP POLICY IF EXISTS "players_delete" ON players;
DROP POLICY IF EXISTS "matches_select" ON matches;
DROP POLICY IF EXISTS "matches_insert" ON matches;
DROP POLICY IF EXISTS "matches_update" ON matches;
DROP POLICY IF EXISTS "matches_delete" ON matches;
DROP POLICY IF EXISTS "match_rests_select" ON match_rests;
DROP POLICY IF EXISTS "match_rests_insert" ON match_rests;
DROP POLICY IF EXISTS "match_rests_update" ON match_rests;
DROP POLICY IF EXISTS "match_rests_delete" ON match_rests;
DROP POLICY IF EXISTS "users_select" ON public.users;
DROP POLICY IF EXISTS "users_insert" ON public.users;
DROP POLICY IF EXISTS "users_update" ON public.users;
DROP POLICY IF EXISTS "users_delete" ON public.users;
DROP POLICY IF EXISTS "audit_logs_select" ON audit_logs;
DROP POLICY IF EXISTS "audit_logs_insert" ON audit_logs;
DROP POLICY IF EXISTS "invitations_select" ON invitations;
DROP POLICY IF EXISTS "invitations_insert" ON invitations;
DROP POLICY IF EXISTS "invitations_update" ON invitations;

-- 4. 旧ヘルパー関数を削除（users(org_id, role) 依存のため、カラム削除前に落とす）
DROP FUNCTION IF EXISTS public.current_user_org_id();
DROP FUNCTION IF EXISTS public.current_user_role();

-- 5. users から org_id / role を削除（プロフィール兼 auth 橋渡しとして id, created_at のみ残す）
ALTER TABLE public.users DROP COLUMN org_id;
ALTER TABLE public.users DROP COLUMN role;

-- 6. 新ヘルパー関数（memberships ベース、アクティブ org を引数で受け取る）
CREATE OR REPLACE FUNCTION public.is_org_member(target uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships
    WHERE user_id = auth.uid() AND org_id = target
  )
$$;

CREATE OR REPLACE FUNCTION public.current_user_role_in(target uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT role FROM public.memberships
  WHERE user_id = auth.uid() AND org_id = target
$$;

-- 7. memberships の RLS
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;

-- 自分の行、または同じ org のメンバーであれば閲覧可
CREATE POLICY "memberships_select" ON public.memberships
  FOR SELECT USING (
    user_id = auth.uid() OR public.is_org_member(org_id)
  );
-- 自分自身の所属を新規作成する用（会作成時に自分を master 追加。admin クライアント併用可）
CREATE POLICY "memberships_insert" ON public.memberships
  FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY "memberships_update" ON public.memberships
  FOR UPDATE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master')
  );
CREATE POLICY "memberships_delete" ON public.memberships
  FOR DELETE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master')
  );

-- 8. 各テーブルのポリシーを memberships ベースで再作成

-- === organizations ===
CREATE POLICY "org_select" ON organizations
  FOR SELECT USING (public.is_org_member(id));
CREATE POLICY "org_update" ON organizations
  FOR UPDATE USING (
    public.current_user_role_in(id) IN ('admin', 'master')
  );
-- INSERT は会作成時に service_role で行うため RLS 不要

-- === grade_templates ===
CREATE POLICY "grade_templates_select" ON grade_templates
  FOR SELECT USING (
    org_id IS NULL OR public.is_org_member(org_id)
  );
CREATE POLICY "grade_templates_insert" ON grade_templates
  FOR INSERT WITH CHECK (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );
CREATE POLICY "grade_templates_update" ON grade_templates
  FOR UPDATE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );
CREATE POLICY "grade_templates_delete" ON grade_templates
  FOR DELETE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );

-- === grade_options（org_id を持たないため grade_templates 経由で判定） ===
CREATE POLICY "grade_options_select" ON grade_options
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM grade_templates gt
      WHERE gt.id = grade_options.template_id
      AND (gt.org_id IS NULL OR public.is_org_member(gt.org_id))
    )
  );
CREATE POLICY "grade_options_insert" ON grade_options
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM grade_templates gt
      WHERE gt.id = grade_options.template_id
      AND public.current_user_role_in(gt.org_id) IN ('admin', 'master', 'editor')
    )
  );
CREATE POLICY "grade_options_update" ON grade_options
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM grade_templates gt
      WHERE gt.id = grade_options.template_id
      AND public.current_user_role_in(gt.org_id) IN ('admin', 'master', 'editor')
    )
  );
CREATE POLICY "grade_options_delete" ON grade_options
  FOR DELETE USING (
    EXISTS (
      SELECT 1 FROM grade_templates gt
      WHERE gt.id = grade_options.template_id
      AND public.current_user_role_in(gt.org_id) IN ('admin', 'master', 'editor')
    )
  );

-- === players ===
CREATE POLICY "players_select" ON players
  FOR SELECT USING (public.is_org_member(org_id));
CREATE POLICY "players_insert" ON players
  FOR INSERT WITH CHECK (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );
CREATE POLICY "players_update" ON players
  FOR UPDATE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );
CREATE POLICY "players_delete" ON players
  FOR DELETE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );

-- === matches ===
CREATE POLICY "matches_select" ON matches
  FOR SELECT USING (public.is_org_member(org_id));
CREATE POLICY "matches_insert" ON matches
  FOR INSERT WITH CHECK (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );
CREATE POLICY "matches_update" ON matches
  FOR UPDATE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );
CREATE POLICY "matches_delete" ON matches
  FOR DELETE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );

-- === match_rests ===
CREATE POLICY "match_rests_select" ON match_rests
  FOR SELECT USING (public.is_org_member(org_id));
CREATE POLICY "match_rests_insert" ON match_rests
  FOR INSERT WITH CHECK (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );
CREATE POLICY "match_rests_update" ON match_rests
  FOR UPDATE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );
CREATE POLICY "match_rests_delete" ON match_rests
  FOR DELETE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );

-- === users（プロフィール行。自分の行のみ扱える） ===
CREATE POLICY "users_select" ON public.users
  FOR SELECT USING (id = auth.uid());
CREATE POLICY "users_insert" ON public.users
  FOR INSERT WITH CHECK (id = auth.uid());

-- === audit_logs ===
CREATE POLICY "audit_logs_select" ON audit_logs
  FOR SELECT USING (public.is_org_member(org_id));
CREATE POLICY "audit_logs_insert" ON audit_logs
  FOR INSERT WITH CHECK (
    public.is_org_member(org_id)
    AND user_id = auth.uid()
  );

-- === invitations ===
CREATE POLICY "invitations_select" ON invitations
  FOR SELECT USING (public.is_org_member(org_id));
CREATE POLICY "invitations_insert" ON invitations
  FOR INSERT WITH CHECK (
    public.current_user_role_in(org_id) IN ('admin', 'master')
  );
CREATE POLICY "invitations_update" ON invitations
  FOR UPDATE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master')
  );

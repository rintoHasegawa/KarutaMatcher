-- ============================================================
-- Step 6: 認証・マルチテナント
-- users, audit_logs, invitations テーブル作成
-- updated_by カラム追加
-- RLS ポリシー設定
-- ============================================================

-- 1. users テーブル（Supabase Auth と紐づけ）
CREATE TABLE public.users (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES organizations(id),
  role text NOT NULL DEFAULT 'viewer'
    CHECK (role IN ('admin', 'master', 'editor', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_users_org_id ON public.users(org_id);

-- 2. audit_logs テーブル（Undo 用、最小限）
CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  action text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  table_name text NOT NULL,
  record_id uuid NOT NULL,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_org_created ON audit_logs(org_id, created_at DESC);
CREATE INDEX idx_audit_logs_user_created ON audit_logs(user_id, created_at DESC);

-- 3. invitations テーブル（メンバー招待）
CREATE TABLE public.invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  email text NOT NULL,
  role text NOT NULL DEFAULT 'editor'
    CHECK (role IN ('editor', 'viewer')),
  invited_by uuid NOT NULL REFERENCES auth.users(id),
  token text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(32), 'hex'),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_invitations_token ON invitations(token);
CREATE INDEX idx_invitations_org ON invitations(org_id);

-- 4. updated_by カラム追加
ALTER TABLE players ADD COLUMN updated_by uuid REFERENCES auth.users(id);
ALTER TABLE matches ADD COLUMN updated_by uuid REFERENCES auth.users(id);
ALTER TABLE match_rests ADD COLUMN updated_by uuid REFERENCES auth.users(id);

-- 5. ヘルパー関数（RLS ポリシー用）
CREATE OR REPLACE FUNCTION public.current_user_org_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT org_id FROM public.users WHERE id = auth.uid()
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT role FROM public.users WHERE id = auth.uid()
$$;

-- 6. 全テーブルの RLS を有効化
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE grade_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE grade_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE players ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_rests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;

-- 7. RLS ポリシー

-- === organizations ===
CREATE POLICY "org_select" ON organizations
  FOR SELECT USING (id = public.current_user_org_id());
CREATE POLICY "org_update" ON organizations
  FOR UPDATE USING (
    id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master')
  );
-- INSERT は signup 時に service_role で行うため RLS 不要

-- === grade_templates ===
CREATE POLICY "grade_templates_select" ON grade_templates
  FOR SELECT USING (
    org_id IS NULL OR org_id = public.current_user_org_id()
  );
CREATE POLICY "grade_templates_insert" ON grade_templates
  FOR INSERT WITH CHECK (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );
CREATE POLICY "grade_templates_update" ON grade_templates
  FOR UPDATE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );
CREATE POLICY "grade_templates_delete" ON grade_templates
  FOR DELETE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );

-- === grade_options（org_id がないため grade_templates 経由で判定） ===
CREATE POLICY "grade_options_select" ON grade_options
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM grade_templates gt
      WHERE gt.id = grade_options.template_id
      AND (gt.org_id IS NULL OR gt.org_id = public.current_user_org_id())
    )
  );
CREATE POLICY "grade_options_insert" ON grade_options
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM grade_templates gt
      WHERE gt.id = grade_options.template_id
      AND gt.org_id = public.current_user_org_id()
    )
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );
CREATE POLICY "grade_options_update" ON grade_options
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM grade_templates gt
      WHERE gt.id = grade_options.template_id
      AND gt.org_id = public.current_user_org_id()
    )
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );
CREATE POLICY "grade_options_delete" ON grade_options
  FOR DELETE USING (
    EXISTS (
      SELECT 1 FROM grade_templates gt
      WHERE gt.id = grade_options.template_id
      AND gt.org_id = public.current_user_org_id()
    )
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );

-- === players ===
CREATE POLICY "players_select" ON players
  FOR SELECT USING (org_id = public.current_user_org_id());
CREATE POLICY "players_insert" ON players
  FOR INSERT WITH CHECK (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );
CREATE POLICY "players_update" ON players
  FOR UPDATE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );
CREATE POLICY "players_delete" ON players
  FOR DELETE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );

-- === matches ===
CREATE POLICY "matches_select" ON matches
  FOR SELECT USING (org_id = public.current_user_org_id());
CREATE POLICY "matches_insert" ON matches
  FOR INSERT WITH CHECK (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );
CREATE POLICY "matches_update" ON matches
  FOR UPDATE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );
CREATE POLICY "matches_delete" ON matches
  FOR DELETE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );

-- === match_rests ===
CREATE POLICY "match_rests_select" ON match_rests
  FOR SELECT USING (org_id = public.current_user_org_id());
CREATE POLICY "match_rests_insert" ON match_rests
  FOR INSERT WITH CHECK (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );
CREATE POLICY "match_rests_update" ON match_rests
  FOR UPDATE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );
CREATE POLICY "match_rests_delete" ON match_rests
  FOR DELETE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master', 'editor')
  );

-- === users ===
CREATE POLICY "users_select" ON public.users
  FOR SELECT USING (org_id = public.current_user_org_id());
CREATE POLICY "users_insert" ON public.users
  FOR INSERT WITH CHECK (id = auth.uid());
CREATE POLICY "users_update" ON public.users
  FOR UPDATE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master')
  );
CREATE POLICY "users_delete" ON public.users
  FOR DELETE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master')
  );

-- === audit_logs ===
CREATE POLICY "audit_logs_select" ON audit_logs
  FOR SELECT USING (org_id = public.current_user_org_id());
CREATE POLICY "audit_logs_insert" ON audit_logs
  FOR INSERT WITH CHECK (
    org_id = public.current_user_org_id()
    AND user_id = auth.uid()
  );

-- === invitations ===
CREATE POLICY "invitations_select" ON invitations
  FOR SELECT USING (org_id = public.current_user_org_id());
CREATE POLICY "invitations_insert" ON invitations
  FOR INSERT WITH CHECK (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master')
  );
CREATE POLICY "invitations_update" ON invitations
  FOR UPDATE USING (
    org_id = public.current_user_org_id()
    AND public.current_user_role() IN ('admin', 'master')
  );

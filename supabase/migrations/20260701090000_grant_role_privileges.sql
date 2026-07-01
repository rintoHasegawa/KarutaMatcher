-- ============================================================
-- Supabase の anon/authenticated/service_role ロールに public スキーマの標準権限を明示付与する。
-- 一部環境（ローカル等）でデフォルト権限が適用されず、RLS 有効テーブルへのアクセスが
-- テーブルレベル GRANT 不足で permission denied (42501) になるのを防ぐ。
-- RLS は各テーブルで有効なため、行レベルのアクセス制御はポリシーが担保する。
-- ============================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;

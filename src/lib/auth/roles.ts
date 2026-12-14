// ロールの型・定数のみを集約したクライアント安全モジュール。
// session.ts は next/headers（サーバー専用 API）を import するため、
// Client Component から直接 import するとクライアントバンドルに
// サーバー専用コードが混入してビルドが壊れる。型・定数はここに切り出し、
// クライアント側（Header 等）はこのファイルを参照する。

export type UserRole = 'admin' | 'master' | 'editor' | 'viewer';

export type UserSession = {
  userId: string;
  orgId: string;
  role: UserRole;
};

/** WRITE 操作が可能なロール */
export const WRITE_ROLES: UserRole[] = ['admin', 'master', 'editor'];

/** メンバー管理（権限変更・招待・削除）が可能なロール */
export const MANAGE_ROLES: UserRole[] = ['admin', 'master'];

/**
 * かるた会の設定変更（organizations の更新: ソート順・区分テンプレートの適用/削除）が可能なロール。
 * organizations の RLS（org_update）が admin / master に限られるため、API でも同じ範囲に絞る。
 * 区分（grade_options）の追加・編集・削除・並べ替えは WRITE_ROLES（editor 以上）で行える。
 */
export const ORG_SETTINGS_ROLES: UserRole[] = ['admin', 'master'];

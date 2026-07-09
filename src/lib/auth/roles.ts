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

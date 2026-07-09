/**
 * テスト用: getSession が参照する x-org-id ヘッダ（アクティブ org）の値を保持する。
 *
 * 本番の getSession は next/headers の `headers()` から x-org-id を読む。
 * テストでは setup.ts が next/headers をモックし、その値をこのモジュールから供給する。
 * `createAuthedMockClient` が認証ユーザーの orgId をここへセットする。
 */
let activeOrgId: string | null = null;

/** テストで x-org-id ヘッダに載せる org を設定する（null でヘッダ無し） */
export function setActiveOrgHeader(orgId: string | null): void {
  activeOrgId = orgId;
}

/** setup.ts の next/headers モックから参照される現在値 */
export function getActiveOrgHeader(): string | null {
  return activeOrgId;
}

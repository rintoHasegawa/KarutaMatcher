import { ORG_ID_HEADER } from '@/constants/org';

// アクティブなかるた会 ID。OrgProvider（クライアント）から同期される。
// apiFetch はフックではない素の関数のため、Context ではなくモジュール変数で保持する。
let activeOrgId: string | null = null;

/** アクティブなかるた会 ID を設定する（OrgProvider から呼ぶ） */
export function setActiveOrgId(orgId: string | null): void {
  activeOrgId = orgId;
}

/**
 * アクティブなかるた会 ID を x-org-id ヘッダに自動付与する fetch ラッパー。
 * クライアントコンポーネントから API を呼ぶ際は fetch の代わりにこれを使う。
 * @param path - API パス（例: '/api/players'）
 * @param options - fetch のオプション
 */
export async function apiFetch(
  path: string,
  options?: RequestInit,
): Promise<Response> {
  const headers = new Headers(options?.headers);
  if (activeOrgId) {
    headers.set(ORG_ID_HEADER, activeOrgId);
  }
  return fetch(path, { ...options, headers });
}

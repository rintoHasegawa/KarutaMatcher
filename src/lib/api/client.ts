import { ORG_ID_HEADER } from '@/constants/org';

import { noteServerTime } from './server-clock';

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
  const res = await fetch(path, { ...options, headers });
  noteServerTime(res);
  return res;
}

/**
 * 失敗したレスポンスから画面に表示するエラーメッセージを取り出す。
 * API が `{ error: string }` を返していればそれを、本文が JSON でない・error が無い場合は fallback を返す。
 * @param res - `res.ok` が false のレスポンス
 * @param fallback - API のエラー本文が無いときに表示する定型文
 */
export async function readApiErrorMessage(res: Response, fallback: string): Promise<string> {
  const body: unknown = await res.json().catch(() => null);
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' && body.error) {
    return body.error;
  }
  return fallback;
}

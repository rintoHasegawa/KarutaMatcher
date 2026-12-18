import { orgPath } from '@/constants/org';

/** 戻り先を解釈するときの仮の基準 URL（同じ origin のままかで外部への遷移を見分ける） */
const BASE_URL = 'http://return-path.invalid';

/**
 * クエリで受け取った戻り先を，アクティブなかるた会の中のパスに限って返す．
 * 外部サイトへ飛ばされる（オープンリダイレクト）のを防ぐため，`//evil.example`・`https://…`・`\` 等や
 * 他のかるた会のパスは受け付けない
 * @param raw - クエリの値（未指定は null）
 * @param orgId - アクティブなかるた会 ID
 * @returns 受け付けたパス（パス・クエリ・ハッシュ）．受け付けないときは null
 */
export function safeOrgReturnPath(raw: string | null, orgId: string): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null;
  // 制御文字（改行等）を含む値は解釈の差で別の URL になりうるため受け付けない
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, BASE_URL);
  } catch {
    return null;
  }
  if (url.origin !== BASE_URL) return null;
  const prefix = orgPath(orgId);
  if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

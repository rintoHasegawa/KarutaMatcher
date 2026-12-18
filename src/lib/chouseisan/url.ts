import { CHOUSEISAN_HASH_PATTERN, CHOUSEISAN_HOST, CHOUSEISAN_SHEET_PATH } from '@/constants/attendance';

/**
 * 入力された調整さんの出欠表 URL を検証し，出欠表のハッシュ（小文字の 16 進 32 桁）を返す．
 *
 * 取得先を調整さんに限る（SSRF 防止）ため，ホストは chouseisan.com の完全一致，パスは `/s`，
 * ポート・ユーザー情報なしに限る．取得時は戻り値のハッシュから URL を組み立て直す
 * （{@link chouseisanSheetUrl}）ので，入力の URL そのものには取得しない．
 * @param input - 利用者が入力した URL
 * @returns ハッシュ．調整さんの出欠表の URL でなければ null
 */
export function parseChouseisanUrl(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.hostname !== CHOUSEISAN_HOST || url.port !== '' || url.username !== '' || url.password !== '') {
    return null;
  }
  if (url.pathname !== CHOUSEISAN_SHEET_PATH) return null;
  const hashes = url.searchParams.getAll('h');
  if (hashes.length !== 1 || !CHOUSEISAN_HASH_PATTERN.test(hashes[0])) return null;
  return hashes[0].toLowerCase();
}

/**
 * 出欠表のハッシュから，取得に使う URL を組み立てる（常に https://chouseisan.com）
 * @param hash - {@link parseChouseisanUrl} で検証済みのハッシュ
 */
export function chouseisanSheetUrl(hash: string): string {
  return `https://${CHOUSEISAN_HOST}${CHOUSEISAN_SHEET_PATH}?h=${encodeURIComponent(hash)}`;
}

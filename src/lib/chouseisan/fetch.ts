import {
  CHOUSEISAN_FETCH_TIMEOUT_MS,
  CHOUSEISAN_HASH_PATTERN,
  CHOUSEISAN_MAX_RESPONSE_BYTES,
  CHOUSEISAN_USER_AGENT,
} from '@/constants/attendance';

import { chouseisanSheetUrl } from './url';

/**
 * 調整さんからの取得に失敗した理由．
 * - network: つながらない・タイムアウト・想定外の応答（リダイレクト・5xx・大きすぎる等）
 * - not_found: 出欠表が無い（404．削除された・URL の誤り）
 */
export type ChouseisanFetchErrorKind = 'network' | 'not_found';

/** 調整さんからの取得に失敗した */
export class ChouseisanFetchError extends Error {
  readonly kind: ChouseisanFetchErrorKind;

  constructor(kind: ChouseisanFetchErrorKind, detail: string) {
    super(`chouseisan fetch failed (${kind}): ${detail}`);
    this.name = 'ChouseisanFetchError';
    this.kind = kind;
  }
}

/** 本文を上限まで読む（上限を超えたら読むのをやめて失敗にする） */
async function readLimitedText(res: Response, limit: number): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    throw new ChouseisanFetchError('network', 'response too large');
  }
  if (!res.body) return '';

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new ChouseisanFetchError('network', 'response too large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * 調整さんの出欠表ページ（HTML）を取得する（サーバー専用）．
 *
 * 取得先はハッシュから組み立てた https://chouseisan.com/s?h=... だけで，リダイレクトは
 * 追わずに失敗にする（他のホストへ誘導されないように）．タイムアウトと本文の大きさに上限を付ける．
 * Cookie・認証情報は送らない．
 * @param hash - 検証済みの出欠表のハッシュ
 * @returns ページの HTML
 * @throws ChouseisanFetchError - 取得に失敗したとき
 */
export async function fetchChouseisanHtml(hash: string): Promise<string> {
  if (!CHOUSEISAN_HASH_PATTERN.test(hash)) {
    throw new ChouseisanFetchError('not_found', 'invalid hash');
  }

  let res: Response;
  try {
    res = await fetch(chouseisanSheetUrl(hash), {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'User-Agent': CHOUSEISAN_USER_AGENT, Accept: 'text/html' },
      signal: AbortSignal.timeout(CHOUSEISAN_FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ChouseisanFetchError('network', error instanceof Error ? error.message : String(error));
  }

  if (res.status === 404) throw new ChouseisanFetchError('not_found', 'status 404');
  if (res.status !== 200) {
    // リダイレクト（3xx）も本文を読まずに失敗にする
    throw new ChouseisanFetchError('network', `status ${res.status}`);
  }

  try {
    return await readLimitedText(res, CHOUSEISAN_MAX_RESPONSE_BYTES);
  } catch (error) {
    if (error instanceof ChouseisanFetchError) throw error;
    throw new ChouseisanFetchError('network', error instanceof Error ? error.message : String(error));
  }
}

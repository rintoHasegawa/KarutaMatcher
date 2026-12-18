import { ORGANIZATIONS_PATH } from '@/constants/org';

/** 制御文字（C0・DEL）とバックスラッシュ．ブラウザが `/` とみなしたり読み飛ばしたりする文字 */
const UNSAFE_CHARS = /[\u0000-\u001f\u007f\\]/;

/**
 * ログイン後の戻り先（redirectTo）をアプリ内のパスに限る（オープンリダイレクト対策．Issue #265）．
 * `/` で始まり `//` で始まらないパスだけを受け付け，それ以外（`@host`・`.host`・`//host`・
 * 絶対 URL・制御文字やバックスラッシュを含む値・null）は既定の戻り先（かるた会一覧）に置き換える．
 * 返す値は `origin` に連結して使う前提のパス（クエリ・ハッシュを含みうる）．
 */
export function safeRedirectPath(redirectTo: string | null | undefined, origin: string): string {
  if (!redirectTo || !redirectTo.startsWith('/') || redirectTo.startsWith('//')) {
    return ORGANIZATIONS_PATH;
  }
  if (UNSAFE_CHARS.test(redirectTo)) {
    return ORGANIZATIONS_PATH;
  }

  // 二重の防御: 解決した結果が自分のオリジンのままであることを確かめる
  try {
    const resolved = new URL(redirectTo, origin);
    // `/.//host` のように正規化すると `//` で始まるパスは，相対の遷移先に使うと外部ホストになるため拒否する
    if (resolved.origin !== new URL(origin).origin || resolved.pathname.startsWith('//')) {
      return ORGANIZATIONS_PATH;
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return ORGANIZATIONS_PATH;
  }
}

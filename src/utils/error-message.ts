/**
 * 例外オブジェクトから表示用のエラーメッセージを取り出す
 *
 * catch で受け取る値は unknown 型であり Error とは限らないため，
 * Error インスタンスのときのみ `.message` を使い，それ以外は fallback を返す．
 *
 * @param e - catch で捕捉した値（型は unknown）
 * @param fallback - Error 以外だった場合に返すメッセージ
 * @returns 表示用のエラーメッセージ
 */
export function formatErrorMessage(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

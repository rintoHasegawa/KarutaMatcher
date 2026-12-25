/**
 * 文字列を上限の長さ（UTF-16 単位）で切り詰める．境目が絵文字等（サロゲートペア）の途中なら，その文字ごと除く．
 * 片方だけ残ると JSON・DB に保存できない文字列になるため
 * @param text - 元の文字列
 * @param maxLength - 上限の長さ
 */
export function truncateText(text: string, maxLength: number): string {
  const truncated = text.slice(0, maxLength);
  const splitsPair = /[\uD800-\uDBFF]$/.test(truncated) && /^[\uDC00-\uDFFF]/.test(text.slice(maxLength));
  return splitsPair ? truncated.slice(0, -1) : truncated;
}

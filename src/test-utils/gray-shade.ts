/** 要素に付いた文字の灰色（text-gray-*）の濃さを返す（大きいほど濃い）．無ければ失敗させる．hover: 等の付いた指定は見ない */
export function grayTextShade(element: Element): number {
  const shade = element.className.match(/(?:^|\s)text-gray-(\d+)(?=\s|$)/)?.[1];
  if (!shade) throw new Error(`text-gray-* が無い: ${element.className}`);
  return Number(shade);
}

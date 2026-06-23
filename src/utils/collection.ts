/** id を持つ要素の配列を id をキーとした Map に変換する */
export function mapById<T extends { id: string }>(items: T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]));
}

/**
 * 選手が検索キーワードに名前またはカナ名で一致するか判定する
 * @param player - name / name_kana を持つ選手
 * @param lowerKeyword - 小文字化済みの検索キーワード（呼び出し側で toLowerCase() しておくこと）
 */
export function playerMatchesKeyword(
  player: { name: string; name_kana: string },
  lowerKeyword: string,
): boolean {
  return (
    player.name.toLowerCase().includes(lowerKeyword) ||
    player.name_kana.toLowerCase().includes(lowerKeyword)
  );
}

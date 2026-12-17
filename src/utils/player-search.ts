import { toHiragana } from '@/utils/kana';
import { kanaVowel, romajiToKanaCandidates } from '@/utils/romaji';

type SearchablePlayer = { name: string; name_kana: string };

/** 直前の母音ごとに，長音として読み飛ばすかな（おお・おう，えい 等） */
const LONG_VOWEL_EXTENSIONS: Record<string, string> = {
  a: 'あ',
  i: 'い',
  u: 'う',
  e: 'えい',
  o: 'おう',
};

/**
 * 長音の表記ゆれを吸収したかなを返す（照合専用．おおの・おうの・おーの → おの）
 *
 * 読みの「おお」とローマ字の ono（おの）を一致させるため，読み・キーワードの両方から
 * 長音符と，直前と同じ母音を伸ばすだけのかなを取り除く．情報が落ちる変換なので表示には使わない．
 */
function toLooseKana(hiragana: string): string {
  let result = '';
  let lastVowel: string | null = null;
  for (const ch of hiragana) {
    if (ch === 'ー') continue;
    if (lastVowel !== null && LONG_VOWEL_EXTENSIONS[lastVowel].includes(ch)) continue;
    result += ch;
    lastVowel = kanaVowel(ch);
  }
  return result;
}

/**
 * 検索キーワードから，選手が一致するかを判定する関数を作る
 *
 * 一致の条件（いずれか）:
 * - 名前（name）にキーワードが含まれる（英字の名前のため大文字小文字は無視）
 * - 読み（name_kana）に，キーワードをかなに直したものが含まれる
 *   （ローマ字はひらがなに直す．ひらがな・カタカナは区別しない．長音の表記ゆれは吸収する．
 *   入力途中で末尾が子音だけでも，それまでの部分と続きうるかなで照合する）
 *
 * 多数の選手を絞り込むときは，キーワードの変換を 1 回で済ませるためこちらを使う．
 * @param keyword - 検索キーワード（空文字ならすべての選手に一致する）
 * @returns 選手がキーワードに一致するかを返す関数
 */
export function createPlayerKeywordMatcher(keyword: string): (player: SearchablePlayer) => boolean {
  const lowerKeyword = keyword.toLowerCase();
  if (lowerKeyword === '') return () => true;

  const kanaCandidates = romajiToKanaCandidates(lowerKeyword).map((kana) => {
    const hiragana = toHiragana(kana);
    return { hiragana, loose: toLooseKana(hiragana) };
  });

  return (player) => {
    if (player.name.toLowerCase().includes(lowerKeyword)) return true;
    const reading = toHiragana(player.name_kana);
    const looseReading = toLooseKana(reading);
    // 長音を落とすと「さとう」に「う」が含まれなくなる等の取りこぼしが出るため，そのままの読みとも照合する
    return kanaCandidates.some(
      ({ hiragana, loose }) => reading.includes(hiragana) || (loose !== '' && looseReading.includes(loose)),
    );
  };
}

/**
 * 選手が検索キーワードに名前または読みで一致するか判定する（条件は createPlayerKeywordMatcher を参照）
 * @param player - name / name_kana を持つ選手
 * @param keyword - 検索キーワード（大文字小文字は問わない）
 */
export function playerMatchesKeyword(player: SearchablePlayer, keyword: string): boolean {
  return createPlayerKeywordMatcher(keyword)(player);
}

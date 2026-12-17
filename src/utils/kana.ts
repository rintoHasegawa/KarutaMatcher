/** カタカナ（ァ〜ヶ・ヽヾ）をひらがなに変換する．長音符「ー」等それ以外の文字はそのまま残す */
export function toHiragana(str: string): string {
  return str.replace(/[\u30A1-\u30F6\u30FD\u30FE]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60),
  );
}

/** ひらがな（ぁ〜ゖ・ゝゞ）と長音符「ー」のみで構成されているか判定する（空文字はtrue） */
export function isHiraganaOnly(str: string): boolean {
  return str === '' || /^[\u3041-\u3096\u309D\u309E\u30FC]+$/.test(str);
}

/** ひらがなに対応する文字の無いカタカナの寄せ先（濁点を外す．ヿ は こと の合字） */
const LEGACY_KATAKANA_REPLACEMENTS: Record<string, string> = {
  'ヷ': 'わ',
  'ヸ': 'ゐ',
  'ヹ': 'ゑ',
  'ヺ': 'を',
  'ヿ': 'こと',
};

/**
 * 読みがカタカナだった頃のデータを，ひらがなの読みに直す
 *
 * 旧 UI / API は中黒・空白や ヷ 等も通していたため，カタカナのひらがな化に加えてそれらも片付ける
 * （残ると編集画面で警告が出て更新できない）．規則はマイグレーション
 * 20261217184325_name_kana_to_hiragana.sql と同じ．英字等，直せない文字はそのまま残す．
 */
export function normalizeLegacyNameKana(str: string): string {
  return toHiragana(str)
    .replace(/[ヷヸヹヺヿ]/g, (ch) => LEGACY_KATAKANA_REPLACEMENTS[ch])
    .replace(/[・゠\s]/g, '');
}

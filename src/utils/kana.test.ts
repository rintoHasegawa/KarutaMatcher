// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { toHiragana, isHiraganaOnly, normalizeLegacyNameKana } from './kana';

describe('toHiragana', () => {
  test('カタカナをひらがなに変換する', () => {
    expect(toHiragana('ヤマダ')).toBe('やまだ');
  });

  test('濁音・半濁音・拗音・促音も変換する', () => {
    expect(toHiragana('ガギャッパ')).toBe('がぎゃっぱ');
  });

  test('既にひらがなの文字はそのまま', () => {
    expect(toHiragana('やまだ')).toBe('やまだ');
  });

  test('カタカナ・ひらがな・その他が混在しても該当文字のみ変換', () => {
    expect(toHiragana('ヤマABC田ダ')).toBe('やまABC田だ');
  });

  test('空文字は空文字を返す', () => {
    expect(toHiragana('')).toBe('');
  });

  test('長音符「ー」や句読点は変換しない', () => {
    expect(toHiragana('コーヒー、。')).toBe('こーひー、。');
  });

  test('範囲端（ァ・ヶ）も変換する', () => {
    expect(toHiragana('ァヶ')).toBe('ぁゖ');
  });

  test('ヴ→ゔ，ヵヶ→ゕゖ，ヽヾ→ゝゞ に変換する', () => {
    expect(toHiragana('ヴ')).toBe('ゔ');
    expect(toHiragana('ヵヶ')).toBe('ゕゖ');
    expect(toHiragana('ヽヾ')).toBe('ゝゞ');
  });

  test('ヰ・ヱ・ヲ・ン も変換する', () => {
    expect(toHiragana('ヰヱヲン')).toBe('ゐゑをん');
  });

  test('変換結果はひらがなのみと判定される', () => {
    expect(isHiraganaOnly(toHiragana('ヤマダタロー'))).toBe(true);
  });
});

describe('isHiraganaOnly', () => {
  test('ひらがなのみは true', () => {
    expect(isHiraganaOnly('やまだたろう')).toBe(true);
  });

  test('長音符を含むひらがなは true', () => {
    expect(isHiraganaOnly('こーひー')).toBe(true);
  });

  test('範囲端（ぁ・ゖ）と ゝゞ・ゔ は true', () => {
    expect(isHiraganaOnly('ぁゖゝゞゔ')).toBe(true);
  });

  test('空文字は true', () => {
    expect(isHiraganaOnly('')).toBe(true);
  });

  test('カタカナを含むと false', () => {
    expect(isHiraganaOnly('やまだタロウ')).toBe(false);
  });

  test('英数字を含むと false', () => {
    expect(isHiraganaOnly('やまだabc')).toBe(false);
    expect(isHiraganaOnly('やまだ1')).toBe(false);
  });

  test('漢字を含むと false', () => {
    expect(isHiraganaOnly('山田')).toBe(false);
  });

  test('空白・中黒を含むと false', () => {
    expect(isHiraganaOnly('やまだ たろう')).toBe(false);
    expect(isHiraganaOnly('やまだ　たろう')).toBe(false);
    expect(isHiraganaOnly('やまだ・たろう')).toBe(false);
  });
});

describe('normalizeLegacyNameKana', () => {
  test('カタカナをひらがなに変換する', () => {
    expect(normalizeLegacyNameKana('ヤマダタロウ')).toBe('やまだたろう');
  });

  test('ヷヸヹヺ は わゐゑを に変換する', () => {
    expect(normalizeLegacyNameKana('ヷヸヹヺ')).toBe('わゐゑを');
  });

  test('ヿ は こと に変換する', () => {
    expect(normalizeLegacyNameKana('ヿ')).toBe('こと');
  });

  test('中黒「・」と「゠」を削除する', () => {
    expect(normalizeLegacyNameKana('ヤマダ・タロウ')).toBe('やまだたろう');
    expect(normalizeLegacyNameKana('ヤマダ゠タロウ')).toBe('やまだたろう');
  });

  test('半角・全角の空白類を削除する', () => {
    expect(normalizeLegacyNameKana('ヤマダ タロウ')).toBe('やまだたろう');
    expect(normalizeLegacyNameKana('ヤマダ　タロウ')).toBe('やまだたろう');
    expect(normalizeLegacyNameKana(' ヤマダ\tタロウ\n')).toBe('やまだたろう');
  });

  test('長音符「ー」は残す', () => {
    expect(normalizeLegacyNameKana('サトー')).toBe('さとー');
  });

  test('英字はそのまま残す', () => {
    expect(normalizeLegacyNameKana('ジョン Smith')).toBe('じょんSmith');
  });

  test('既にひらがなの読みは変わらない', () => {
    expect(normalizeLegacyNameKana('やまだたろう')).toBe('やまだたろう');
  });

  test('空文字は空文字を返す', () => {
    expect(normalizeLegacyNameKana('')).toBe('');
  });

  test('旧データの典型例は正規化後にひらがなのみと判定される', () => {
    expect(isHiraganaOnly(normalizeLegacyNameKana('ヤマダ・ヴィヨン　ヿヷー'))).toBe(true);
  });
});

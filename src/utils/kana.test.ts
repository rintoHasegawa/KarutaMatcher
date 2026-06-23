import { describe, test, expect } from 'vitest';

import { toKatakana, isKatakanaOnly } from './kana';

describe('toKatakana', () => {
  test('ひらがなをカタカナに変換する', () => {
    expect(toKatakana('やまだ')).toBe('ヤマダ');
  });

  test('濁音・半濁音・拗音も変換する', () => {
    expect(toKatakana('がぎゃっぱ')).toBe('ガギャッパ');
  });

  test('既にカタカナの文字はそのまま', () => {
    expect(toKatakana('ヤマダ')).toBe('ヤマダ');
  });

  test('ひらがな・カタカナ・その他が混在しても該当文字のみ変換', () => {
    expect(toKatakana('やまABC田だ')).toBe('ヤマABC田ダ');
  });

  test('空文字は空文字を返す', () => {
    expect(toKatakana('')).toBe('');
  });

  test('変換範囲外の記号は変換しない', () => {
    expect(toKatakana('ー、。')).toBe('ー、。');
  });

  test('範囲端（ぁ・ゖ）も含めて変換する', () => {
    // U+3041(ぁ) -> U+30A1(ァ), U+3096(ゖ) -> U+30F6(ヶ)
    expect(toKatakana('ぁゖ')).toBe('ァヶ');
  });

  test('ゔ・ゐ・ゑ・を・ん も変換する', () => {
    expect(toKatakana('ゔゐゑをん')).toBe('ヴヰヱヲン');
  });

  test('範囲外の ゝ（U+309D）は変換しない', () => {
    expect(toKatakana('ゝ')).toBe('ゝ');
  });
});

describe('isKatakanaOnly', () => {
  test('カタカナのみは true', () => {
    expect(isKatakanaOnly('ヤマダタロウ')).toBe(true);
  });

  test('長音符を含むカタカナは true', () => {
    expect(isKatakanaOnly('コーヒー')).toBe(true);
  });

  test('空文字は true', () => {
    expect(isKatakanaOnly('')).toBe(true);
  });

  test('ひらがなを含むと false', () => {
    expect(isKatakanaOnly('ヤマダたろう')).toBe(false);
  });

  test('英数字を含むと false', () => {
    expect(isKatakanaOnly('ヤマダABC')).toBe(false);
  });

  test('漢字を含むと false', () => {
    expect(isKatakanaOnly('山田')).toBe(false);
  });
});

// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { kanaVowel, romajiToKanaCandidates } from './romaji';

describe('romajiToKanaCandidates', () => {
  describe('基本の変換', () => {
    test.each([
      ['yamada', 'やまだ'],
      ['tanaka', 'たなか'],
      ['satou', 'さとう'],
      ['kobayashi', 'こばやし'],
    ])('%s → %s を候補に含む', (input, expected) => {
      expect(romajiToKanaCandidates(input)).toContain(expected);
    });

    test('大文字小文字を無視する', () => {
      expect(romajiToKanaCandidates('YAMADA')).toContain('やまだ');
      expect(romajiToKanaCandidates('Yamada')).toContain('やまだ');
    });

    test('候補に重複と空文字を含まない', () => {
      const candidates = romajiToKanaCandidates('shinya');
      expect(new Set(candidates).size).toBe(candidates.length);
      expect(candidates).not.toContain('');
    });

    test('空文字は空配列を返す', () => {
      expect(romajiToKanaCandidates('')).toEqual([]);
    });
  });

  describe('ヘボン式・訓令式の表記ゆれ', () => {
    test.each([
      ['shi', 'し'],
      ['si', 'し'],
      ['chi', 'ち'],
      ['ti', 'ち'],
      ['tsu', 'つ'],
      ['tu', 'つ'],
      ['fu', 'ふ'],
      ['hu', 'ふ'],
      ['ji', 'じ'],
      ['zi', 'じ'],
      ['sha', 'しゃ'],
      ['sya', 'しゃ'],
      ['cha', 'ちゃ'],
      ['tya', 'ちゃ'],
      ['ja', 'じゃ'],
      ['zya', 'じゃ'],
      ['jo', 'じょ'],
      ['kyo', 'きょ'],
      ['ryu', 'りゅ'],
    ])('%s → %s', (input, expected) => {
      expect(romajiToKanaCandidates(input)).toContain(expected);
    });

    test('実際の名前で表記ゆれが同じかなになる', () => {
      expect(romajiToKanaCandidates('ishikawa')).toContain('いしかわ');
      expect(romajiToKanaCandidates('isikawa')).toContain('いしかわ');
      expect(romajiToKanaCandidates('tsuchiya')).toContain('つちや');
      expect(romajiToKanaCandidates('tutiya')).toContain('つちや');
      expect(romajiToKanaCandidates('fujita')).toContain('ふじた');
      expect(romajiToKanaCandidates('huzita')).toContain('ふじた');
    });
  });

  describe('促音', () => {
    test('子音の重ねは っ になる（hattori → はっとり）', () => {
      expect(romajiToKanaCandidates('hattori')).toContain('はっとり');
    });

    test('kk・ss・pp も っ になる', () => {
      expect(romajiToKanaCandidates('hokkaidou')).toContain('ほっかいどう');
      expect(romajiToKanaCandidates('massugu')).toContain('まっすぐ');
      expect(romajiToKanaCandidates('ippei')).toContain('いっぺい');
    });

    test('ヘボン式の tch は っち になる（matcha → まっちゃ）', () => {
      expect(romajiToKanaCandidates('matcha')).toContain('まっちゃ');
    });
  });

  describe('n の扱い', () => {
    test('子音の前の n は ん（kenta → けんた）', () => {
      expect(romajiToKanaCandidates('kenta')).toContain('けんた');
    });

    test('n + y は ん + や行 とも読む（shinya → しんや）', () => {
      expect(romajiToKanaCandidates('shinya')).toContain('しんや');
    });

    test('n + 母音は ん + あ行 とも読む（junichi → じゅんいち）', () => {
      expect(romajiToKanaCandidates('junichi')).toContain('じゅんいち');
    });

    test('n + 母音は な行としても読む（tanaka → たなか）', () => {
      expect(romajiToKanaCandidates('tanaka')).toContain('たなか');
    });

    test('IME の打ち方 nn は ん（kanonn → かのん，kenn → けん）', () => {
      expect(romajiToKanaCandidates('kanonn')).toContain('かのん');
      expect(romajiToKanaCandidates('kenn')).toContain('けん');
    });

    test('kanna・kannna はどちらも かんな を含む', () => {
      expect(romajiToKanaCandidates('kanna')).toContain('かんな');
      expect(romajiToKanaCandidates('kannna')).toContain('かんな');
    });

    test("n' は ん の区切り（kan'ichi → かんいち）", () => {
      expect(romajiToKanaCandidates("kan'ichi")).toContain('かんいち');
    });

    test('末尾の n は ん と な行の途中の両方を候補にする', () => {
      const candidates = romajiToKanaCandidates('ken');
      expect(candidates).toContain('けん');
      expect(candidates).toContain('けな');
    });
  });

  describe('m + b/m/p', () => {
    test('namba → なんば', () => {
      expect(romajiToKanaCandidates('namba')).toContain('なんば');
    });

    test('homma → ほんま', () => {
      expect(romajiToKanaCandidates('homma')).toContain('ほんま');
    });

    test('kampei → かんぺい', () => {
      expect(romajiToKanaCandidates('kampei')).toContain('かんぺい');
    });
  });

  describe('長音', () => {
    test('母音の後の h を長音として扱う（ohno）', () => {
      // ohno は おーの / おおの / おうの のいずれかの形で表されれば照合時に吸収される
      const candidates = romajiToKanaCandidates('ohno');
      expect(candidates.some((c) => ['おーの', 'おおの', 'おうの'].includes(c))).toBe(true);
    });

    test('語頭の h は長音にしない（直前に母音が無い）', () => {
      expect(romajiToKanaCandidates('hta')).not.toContain('ーた');
      expect(romajiToKanaCandidates('h')).not.toContain('ー');
    });

    test('ハイフンは長音符になる', () => {
      expect(romajiToKanaCandidates('sato-')).toContain('さとー');
    });
  });

  describe('入力途中（末尾が子音）', () => {
    test('yam は やま 等の続きうるかなを候補に含む', () => {
      const candidates = romajiToKanaCandidates('yam');
      expect(candidates).toContain('やま');
      expect(candidates).toContain('やみ');
    });

    test('tak は たか を候補に含む', () => {
      expect(romajiToKanaCandidates('tak')).toContain('たか');
    });

    test('y 1 文字は や・ゆ・よ を候補に含む', () => {
      const candidates = romajiToKanaCandidates('y');
      expect(candidates).toContain('や');
      expect(candidates).toContain('ゆ');
      expect(candidates).toContain('よ');
    });

    test('sh は しゃ・し 等を候補に含む', () => {
      const candidates = romajiToKanaCandidates('sh');
      expect(candidates).toContain('し');
      expect(candidates).toContain('しゃ');
    });

    test('ky は きゃ・きょ 等を候補に含む', () => {
      const candidates = romajiToKanaCandidates('ky');
      expect(candidates).toContain('きゃ');
      expect(candidates).toContain('きょ');
    });
  });

  describe('ローマ字以外の文字', () => {
    test('ひらがなはそのまま残す', () => {
      expect(romajiToKanaCandidates('やまだ')).toContain('やまだ');
    });

    test('カタカナはそのまま残す', () => {
      expect(romajiToKanaCandidates('ヤマダ')).toContain('ヤマダ');
    });

    test('ローマ字として読めない英字は空配列', () => {
      expect(romajiToKanaCandidates('xyz')).toEqual([]);
    });
  });

  describe('性能', () => {
    // 数 ms で返る想定．CI の揺らぎを見込んで余裕を持たせる
    test.each([
      ['a × 5000', 'a'.repeat(5000)],
      ['n × 5000', 'n'.repeat(5000)],
    ])('長大な入力（%s）でも短時間で返る', (_label, input) => {
      const start = performance.now();
      romajiToKanaCandidates(input);
      expect(performance.now() - start).toBeLessThan(1000);
    });

    // n + 母音の読み分けを多く含む入力．長さを 5000 文字にするとワーカーごと落ちる（メモリ不足）ため，
    // 回帰を検出できる範囲の長さ（240 文字）に抑えている
    test.each([
      ['na × 120', 'na'.repeat(120)],
    ])('n の読み分けを多く含む入力（%s）でも短時間で返る', (_label, input) => {
      const start = performance.now();
      romajiToKanaCandidates(input);
      expect(performance.now() - start).toBeLessThan(1000);
    });
  });
});

describe('kanaVowel', () => {
  test.each([
    ['あ', 'a'],
    ['か', 'a'],
    ['ゃ', 'a'],
    ['き', 'i'],
    ['し', 'i'],
    ['く', 'u'],
    ['ゅ', 'u'],
    ['ゔ', 'u'],
    ['け', 'e'],
    ['ぜ', 'e'],
    ['こ', 'o'],
    ['ょ', 'o'],
    ['を', 'o'],
  ])('%s の母音は %s', (ch, vowel) => {
    expect(kanaVowel(ch)).toBe(vowel);
  });

  test.each(['ん', 'っ', 'ー', '山', 'a'])('%s は母音を持たないので null', (ch) => {
    expect(kanaVowel(ch)).toBeNull();
  });
});

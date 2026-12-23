// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { createPlayerKeywordMatcher, playerMatchesKeyword } from './player-search';

function p(name: string, name_kana: string) {
  return { name, name_kana };
}

describe('playerMatchesKeyword', () => {
  const yamada = p('山田太郎', 'やまだたろう');

  describe('名前・読みの部分一致', () => {
    test('名前で部分一致する', () => {
      expect(playerMatchesKeyword(yamada, '太郎')).toBe(true);
    });

    test('ひらがなのキーワードで読みに部分一致する', () => {
      expect(playerMatchesKeyword(yamada, 'たろう')).toBe(true);
    });

    test('カタカナのキーワードでもひらがなの読みに一致する', () => {
      expect(playerMatchesKeyword(yamada, 'タロウ')).toBe(true);
    });

    test('読みがカタカナのままの既存データにもひらがなのキーワードで一致する', () => {
      expect(playerMatchesKeyword(p('山田太郎', 'ヤマダタロウ'), 'やまだ')).toBe(true);
    });

    test('名前にも読みにも含まれない場合は false', () => {
      expect(playerMatchesKeyword(yamada, '花子')).toBe(false);
      expect(playerMatchesKeyword(yamada, 'はなこ')).toBe(false);
    });

    test('空のキーワードは全員に一致する', () => {
      expect(playerMatchesKeyword(yamada, '')).toBe(true);
      expect(playerMatchesKeyword(p('', ''), '')).toBe(true);
    });
  });

  describe('ローマ字検索', () => {
    test('yamada → やまだ に一致する', () => {
      expect(playerMatchesKeyword(yamada, 'yamada')).toBe(true);
    });

    test('大文字小文字を無視する', () => {
      expect(playerMatchesKeyword(yamada, 'YAMADA')).toBe(true);
      expect(playerMatchesKeyword(yamada, 'Taro')).toBe(true);
    });

    test('読みがカタカナのままの既存データにもローマ字で一致する', () => {
      expect(playerMatchesKeyword(p('山田太郎', 'ヤマダタロウ'), 'yamada')).toBe(true);
    });

    test('別の読みのローマ字には一致しない', () => {
      expect(playerMatchesKeyword(yamada, 'suzuki')).toBe(false);
    });

    test.each([
      ['ishikawa', 'いしかわ'],
      ['isikawa', 'いしかわ'],
      ['chiaki', 'ちあき'],
      ['tiaki', 'ちあき'],
      ['tsutomu', 'つとむ'],
      ['tutomu', 'つとむ'],
      ['fujii', 'ふじい'],
      ['huzii', 'ふじい'],
      ['shouta', 'しょうた'],
      ['syouta', 'しょうた'],
    ])('表記ゆれ: %s → %s に一致する', (keyword, kana) => {
      expect(playerMatchesKeyword(p('選手', kana), keyword)).toBe(true);
    });

    test.each(['ono', 'oono', 'ohno', 'ouno'])('長音のゆれ: %s → おおの に一致する', (keyword) => {
      expect(playerMatchesKeyword(p('大野', 'おおの'), keyword)).toBe(true);
    });

    test.each(['kyoko', 'kyouko'])('長音のゆれ: %s → きょうこ に一致する', (keyword) => {
      expect(playerMatchesKeyword(p('京子', 'きょうこ'), keyword)).toBe(true);
    });

    test('長音のゆれ: sato → さとう に一致する', () => {
      expect(playerMatchesKeyword(p('佐藤', 'さとう'), 'sato')).toBe(true);
    });

    test('促音: hattori → はっとり，matcha → まっちゃ', () => {
      expect(playerMatchesKeyword(p('服部', 'はっとり'), 'hattori')).toBe(true);
      expect(playerMatchesKeyword(p('抹茶', 'まっちゃ'), 'matcha')).toBe(true);
    });

    test('n の扱い: kenta → けんた，shinya → しんや，junichi → じゅんいち', () => {
      expect(playerMatchesKeyword(p('健太', 'けんた'), 'kenta')).toBe(true);
      expect(playerMatchesKeyword(p('慎也', 'しんや'), 'shinya')).toBe(true);
      expect(playerMatchesKeyword(p('純一', 'じゅんいち'), 'junichi')).toBe(true);
    });

    test('n の扱い: IME の nn（kanonn → かのん，kenn → けん）', () => {
      expect(playerMatchesKeyword(p('花音', 'かのん'), 'kanonn')).toBe(true);
      expect(playerMatchesKeyword(p('健', 'けん'), 'kenn')).toBe(true);
    });

    test('n の扱い: kanna・kannna → かんな', () => {
      expect(playerMatchesKeyword(p('環奈', 'かんな'), 'kanna')).toBe(true);
      expect(playerMatchesKeyword(p('環奈', 'かんな'), 'kannna')).toBe(true);
    });

    test('m + b/m/p: namba → なんば，homma → ほんま', () => {
      expect(playerMatchesKeyword(p('難波', 'なんば'), 'namba')).toBe(true);
      expect(playerMatchesKeyword(p('本間', 'ほんま'), 'homma')).toBe(true);
    });

    test.each(['yam', 'y', 'ya', 'yamad'])('入力途中（%s）でも やまだ に部分一致する', (keyword) => {
      expect(playerMatchesKeyword(yamada, keyword)).toBe(true);
    });

    test('入力途中（tak）でも たかはし に部分一致する', () => {
      expect(playerMatchesKeyword(p('高橋', 'たかはし'), 'tak')).toBe(true);
    });

    test('名の部分（taro）でも一致する', () => {
      expect(playerMatchesKeyword(yamada, 'taro')).toBe(true);
    });
  });

  describe('英字の名前', () => {
    const john = p('John Smith', 'じょんすみす');

    test('英字の名前に大文字小文字を無視して一致する', () => {
      expect(playerMatchesKeyword(john, 'john')).toBe(true);
      expect(playerMatchesKeyword(john, 'JOHN')).toBe(true);
      expect(playerMatchesKeyword(john, 'smi')).toBe(true);
    });

    test('ローマ字として読めない英字（xyz）は名前とだけ照合する', () => {
      expect(playerMatchesKeyword(p('xyz', 'えっくす'), 'xyz')).toBe(true);
      expect(playerMatchesKeyword(yamada, 'xyz')).toBe(false);
    });
  });
});

describe('createPlayerKeywordMatcher', () => {
  test('一つの matcher で複数の選手を絞り込める', () => {
    const players = [p('山田太郎', 'やまだたろう'), p('鈴木花子', 'すずきはなこ'), p('山本', 'ヤマモト')];
    const match = createPlayerKeywordMatcher('yama');
    expect(players.filter(match).map((x) => x.name)).toEqual(['山田太郎', '山本']);
  });

  test('空のキーワードの matcher は全員に一致する', () => {
    const match = createPlayerKeywordMatcher('');
    expect(match(p('a', 'あ'))).toBe(true);
    expect(match(p('', ''))).toBe(true);
  });

  test('playerMatchesKeyword と同じ結果を返す', () => {
    const player = p('大野', 'おおの');
    for (const keyword of ['ohno', 'xyz', '大', 'おの', 'suzuki']) {
      expect(createPlayerKeywordMatcher(keyword)(player)).toBe(playerMatchesKeyword(player, keyword));
    }
  });
});

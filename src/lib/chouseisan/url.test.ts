// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { chouseisanSheetUrl, parseChouseisanUrl } from './url';

/** 合成のハッシュ（16 進 32 桁） */
const HASH = '0123456789abcdef0123456789abcdef';

describe('parseChouseisanUrl', () => {
  describe('受け付ける URL', () => {
    test('https://chouseisan.com/s?h=<32 桁> からハッシュを返す', () => {
      expect(parseChouseisanUrl(`https://chouseisan.com/s?h=${HASH}`)).toBe(HASH);
    });

    test('http も受け付ける', () => {
      expect(parseChouseisanUrl(`http://chouseisan.com/s?h=${HASH}`)).toBe(HASH);
    });

    test('大文字のハッシュは小文字にして返す', () => {
      expect(parseChouseisanUrl(`https://chouseisan.com/s?h=${HASH.toUpperCase()}`)).toBe(HASH);
    });

    test('前後の空白・改行は取り除いて解釈する', () => {
      expect(parseChouseisanUrl(`  https://chouseisan.com/s?h=${HASH}\n`)).toBe(HASH);
    });

    test('ホスト名の大文字小文字は区別しない', () => {
      expect(parseChouseisanUrl(`https://ChouseiSan.COM/s?h=${HASH}`)).toBe(HASH);
    });

    test('他のクエリパラメータが付いていても h が 1 つなら受け付ける', () => {
      expect(parseChouseisanUrl(`https://chouseisan.com/s?h=${HASH}&utm_source=x`)).toBe(HASH);
    });

    test('ハッシュ（#）が付いていても受け付ける', () => {
      expect(parseChouseisanUrl(`https://chouseisan.com/s?h=${HASH}#top`)).toBe(HASH);
    });
  });

  describe('受け付けない URL（SSRF 対策）', () => {
    test.each([
      ['ホストが chouseisan.com で終わるだけ（別ドメイン）', `https://chouseisan.com.evil.example/s?h=${HASH}`],
      ['ホストの前に別ドメイン', `https://evilchouseisan.com/s?h=${HASH}`],
      ['サブドメイン', `https://www.chouseisan.com/s?h=${HASH}`],
      ['ユーザー情報付き', `https://user@chouseisan.com/s?h=${HASH}`],
      ['ユーザー情報（パスワード）付き', `https://user:pass@chouseisan.com/s?h=${HASH}`],
      ['@ で別ホストへ', `https://chouseisan.com@evil.example/s?h=${HASH}`],
      ['ポート付き', `https://chouseisan.com:8443/s?h=${HASH}`],
      ['パスが /s/', `https://chouseisan.com/s/?h=${HASH}`],
      ['パスが別', `https://chouseisan.com/schedule?h=${HASH}`],
      ['パスがルート', `https://chouseisan.com/?h=${HASH}`],
      ['h が 2 つ', `https://chouseisan.com/s?h=${HASH}&h=${HASH}`],
      ['h が無い', 'https://chouseisan.com/s'],
      ['h が空', 'https://chouseisan.com/s?h='],
      ['h が 31 桁', `https://chouseisan.com/s?h=${HASH.slice(1)}`],
      ['h が 33 桁', `https://chouseisan.com/s?h=${HASH}0`],
      ['h に 16 進以外の文字', `https://chouseisan.com/s?h=${HASH.slice(1)}g`],
      ['IP アドレス', `https://127.0.0.1/s?h=${HASH}`],
      ['localhost', `http://localhost/s?h=${HASH}`],
      ['ftp スキーム', `ftp://chouseisan.com/s?h=${HASH}`],
      ['javascript スキーム', 'javascript:alert(1)'],
      ['file スキーム', `file:///s?h=${HASH}`],
      ['スキームなし', `chouseisan.com/s?h=${HASH}`],
      ['プロトコル相対', `//chouseisan.com/s?h=${HASH}`],
      ['空文字', ''],
      ['空白だけ', '   '],
      ['URL でない文字列', 'not a url'],
    ])('%s: null', (_label, input) => {
      expect(parseChouseisanUrl(input)).toBeNull();
    });

    test.each([
      ['null', null],
      ['undefined', undefined],
      ['数値', 123],
      ['オブジェクト', { url: `https://chouseisan.com/s?h=${HASH}` }],
    ])('文字列でない値（%s）は null', (_label, input) => {
      expect(parseChouseisanUrl(input)).toBeNull();
    });
  });
});

describe('chouseisanSheetUrl', () => {
  test('固定のホスト（https://chouseisan.com）とハッシュから URL を組み立てる', () => {
    expect(chouseisanSheetUrl(HASH)).toBe(`https://chouseisan.com/s?h=${HASH}`);
  });

  test('組み立てた URL は parseChouseisanUrl で同じハッシュに戻る', () => {
    expect(parseChouseisanUrl(chouseisanSheetUrl(HASH))).toBe(HASH);
  });
});

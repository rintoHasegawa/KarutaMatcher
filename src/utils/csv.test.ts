import { describe, expect, test } from 'vitest';

import { buildCsv, type CsvCell } from './csv';

const BOM = '\uFEFF';

/** 1 マスだけの行を出力し，その行の中身を返す */
function cellText(cell: CsvCell): string {
  const csv = buildCsv(['h'], [[cell]]);
  const prefix = `${BOM}h\r\n`;
  expect(csv.startsWith(prefix)).toBe(true);
  expect(csv.endsWith('\r\n')).toBe(true);
  return csv.slice(prefix.length, -'\r\n'.length);
}

/** 仕様: UTF-8 BOM・CRLF．カンマ・引用符・改行は引用する．数式になりうる文字列は先頭に ' を付け，数値は対象外 */
describe('buildCsv', () => {
  test('先頭に BOM を 1 つだけ付け，行を CRLF で区切る', () => {
    expect(buildCsv(['a', 'b'], [['x', 1], ['y', 2]])).toBe(`${BOM}a,b\r\nx,1\r\ny,2\r\n`);
  });

  test('データが無ければ見出しだけ', () => {
    expect(buildCsv(['a', 'b'], [])).toBe(`${BOM}a,b\r\n`);
  });

  test.each<[string, CsvCell, string]>([
    ['null は空欄', null, ''],
    ['空文字は空欄', '', ''],
    ['0 は空欄にしない', 0, '0'],
    ['普通の文字列はそのまま', '山田 太郎', '山田 太郎'],
    ['カンマ', 'a,b', '"a,b"'],
    ['引用符', 'a"b"', '"a""b"""'],
    ['LF', 'a\nb', '"a\nb"'],
    ['CR', 'a\rb', '"a\rb"'],
    ['CRLF', 'a\r\nb', '"a\r\nb"'],
  ])('%s', (_label, cell, expected) => {
    expect(cellText(cell)).toBe(expected);
  });

  test.each([
    ['=', '=1+1', "'=1+1"],
    ['+', '+1', "'+1"],
    ['-', '-1', "'-1"],
    ['@', '@SUM(A1)', "'@SUM(A1)"],
    ['タブ', '\t=1', "'\t=1"],
    ['CR', '\r=1', '"\'\r=1"'],
  ])('%s で始まる文字列は先頭に \' を付ける', (_label, cell, expected) => {
    expect(cellText(cell)).toBe(expected);
  });

  test('数式の無害化と引用を両方行う', () => {
    expect(cellText('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
  });

  test('途中にある = + - @ には \' を付けない', () => {
    expect(cellText('a=b+c-d@e')).toBe('a=b+c-d@e');
  });

  test('負の数値はそのまま出す', () => {
    expect(cellText(-5)).toBe('-5');
  });
});

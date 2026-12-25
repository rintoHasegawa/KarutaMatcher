// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { parseTableText } from './parse-table-text';

/** 仕様: タブ区切り（無ければカンマ）．引用符付きのマス・改行・CRLF・BOM に対応する */
describe('parseTableText', () => {
  test.each<[string, string, string[][]]>([
    ['タブ区切り', 'a\tb\nc\td', [['a', 'b'], ['c', 'd']]],
    ['カンマ区切り', 'a,b\nc,d', [['a', 'b'], ['c', 'd']]],
    ['タブがあればカンマは文字として扱う', 'a,b\tc', [['a,b', 'c']]],
    ['CRLF', 'a,b\r\nc,d\r\n', [['a', 'b'], ['c', 'd']]],
    ['CR だけ', 'a,b\rc,d', [['a', 'b'], ['c', 'd']]],
    ['BOM', '\uFEFFa,b', [['a', 'b']]],
    ['BOM の後に引用符', '\uFEFF"a","b"', [['a', 'b']]],
    ['引用符の中の区切り', '"a,b",c', [['a,b', 'c']]],
    ['引用符の中のタブ', '"a\tb"\tc', [['a\tb', 'c']]],
    ['引用符の中の改行', '"a\r\nb"\tc\nd\te', [['a\nb', 'c'], ['d', 'e']]],
    ['二重の引用符', '"a""b",c', [['a"b', 'c']]],
    ['途中の引用符は文字のまま', 'a"b,c', [['a"b', 'c']]],
    ['空の引用符', '"",a', [['', 'a']]],
    ['空のマス', 'a,,b,', [['a', '', 'b', '']]],
    ['1 列だけ', 'a\nb', [['a'], ['b']]],
    ['空文字', '', []],
  ])('%s', (_label, text, expected) => {
    expect(parseTableText(text)).toEqual(expected);
  });
});

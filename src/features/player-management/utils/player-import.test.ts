// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { createPlayerWithGrade } from '@/test-utils/fixtures/player';

import { parsePlayerImport } from './player-import';
import { buildPlayerListCsv } from './player-list-csv';

const GRADES = [
  { id: 'g-adult', label: '社会人' },
  { id: 'g-high', label: '高校 1年' },
];

function parseOne(cells: string[], grades = GRADES) {
  const rows = parsePlayerImport(cells.join('\t'), grades);
  expect(rows).toHaveLength(1);
  return rows[0];
}

/** 仕様: 列は 名前, よみ, 級, 区分, 所属かるた会名 */
describe('parsePlayerImport: 列', () => {
  test('5 列を順に読む', () => {
    expect(parseOne(['山田太郎', 'やまだたろう', 'A', '社会人', '○○会'])).toMatchObject({
      line: 1,
      name: '山田太郎',
      nameKana: 'やまだたろう',
      rank: 'A',
      gradeLabel: '社会人',
      gradeOptionId: 'g-adult',
      guestOrgName: '○○会',
      errors: [],
    });
  });

  test('級以降は省略でき，C 級・区分なし・ゲストでない，になる', () => {
    expect(parseOne(['山田太郎', 'やまだたろう'])).toMatchObject({
      rank: 'C',
      gradeOptionId: null,
      guestOrgName: '',
      errors: [],
    });
  });

  test('カンマ区切りも読む', () => {
    expect(parsePlayerImport('山田太郎,やまだたろう,B', GRADES)).toMatchObject([
      { name: '山田太郎', nameKana: 'やまだたろう', rank: 'B', errors: [] },
    ]);
  });

  test('カタカナのよみはひらがなにする', () => {
    expect(parseOne(['山田太郎', 'ヤマダタロウ'])).toMatchObject({ nameKana: 'やまだたろう', errors: [] });
  });

  test('6 列目以降に値があればエラー，空ならエラーにしない', () => {
    expect(parseOne(['山田', 'やまだ', 'A', '', '', 'x']).errors).toHaveLength(1);
    expect(parseOne(['山田', 'やまだ', 'A', '', '', '', 'x']).errors).toHaveLength(1);
    expect(parseOne(['山田', 'やまだ', 'A', '', '', '', ' ']).errors).toEqual([]);
  });

  test('選手一覧の CSV をそのまま貼り付けたら，列の並びが違うためエラーにする', () => {
    const csv = buildPlayerListCsv([createPlayerWithGrade({ name: '山田太郎', name_kana: 'やまだたろう' })]);

    const rows = parsePlayerImport(csv, GRADES);

    expect(rows).toHaveLength(1);
    expect(rows[0].errors.length).toBeGreaterThan(0);
  });
});

describe('parsePlayerImport: 見出し・空行', () => {
  test('見出しと空行を飛ばし，行番号は貼り付けた表のものにする', () => {
    const text = '名前\tよみ\t級\r\n\r\n山田\tやまだ\tA\r\n\t\t\r\n佐藤\tさとう\tB\r\n';

    expect(parsePlayerImport(text, GRADES).map(({ line, name }) => [line, name])).toEqual([
      [3, '山田'],
      [5, '佐藤'],
    ]);
  });

  test('空行の後の見出しも飛ばす', () => {
    expect(parsePlayerImport('\n名前,よみ\n山田,やまだ', GRADES).map((r) => r.name)).toEqual(['山田']);
  });

  test('見出しが無ければ 1 行目から読む', () => {
    expect(parsePlayerImport('山田,やまだ\n佐藤,さとう', GRADES).map((r) => r.name)).toEqual(['山田', '佐藤']);
  });

  test.each(['', '  \n\t\n', '名前\tよみ'])('選手の行が無ければ空（%j）', (text) => {
    expect(parsePlayerImport(text, GRADES)).toEqual([]);
  });
});

describe('parsePlayerImport: 級', () => {
  test.each([
    ['A', 'A'],
    ['A級', 'A'],
    ['ａ', 'A'],
    ['Ａ級', 'A'],
    ['f', 'F'],
    [' B 級 ', 'B'],
    ['', 'C'],
    ['  ', 'C'],
  ])('%j は %s 級', (cell, rank) => {
    expect(parseOne(['山田', 'やまだ', cell])).toMatchObject({ rank, errors: [] });
  });

  test.each(['G', '初段', 'AB', '級'])('%s はエラーにし，書かれた文字を示す', (cell) => {
    const row = parseOne(['山田', 'やまだ', cell]);

    expect(row.rank).toBe(cell);
    expect(row.errors).toHaveLength(1);
    expect(row.errors[0]).toContain(cell);
  });
});

describe('parsePlayerImport: 区分', () => {
  test('空白・全角半角の違いは同じ区分とみなす', () => {
    expect(parseOne(['山田', 'やまだ', 'A', '高校１年'])).toMatchObject({ gradeOptionId: 'g-high', errors: [] });
  });

  test('会に無い区分はエラー', () => {
    const row = parseOne(['山田', 'やまだ', 'A', '大学生']);

    expect(row.gradeOptionId).toBeNull();
    expect(row.errors).toEqual([expect.stringContaining('大学生')]);
  });

  test('「未設定」は区分なし', () => {
    expect(parseOne(['山田', 'やまだ', 'A', '未設定'])).toMatchObject({ gradeOptionId: null, errors: [] });
  });

  test('全角半角だけが違う区分があるときは，そのまま一致する方を選ぶ', () => {
    const grades = [{ id: 'half', label: '1年' }, { id: 'full', label: '１年' }];

    expect(parseOne(['山田', 'やまだ', 'A', '１年'], grades).gradeOptionId).toBe('full');
    expect(parseOne(['山田', 'やまだ', 'A', '1年'], grades).gradeOptionId).toBe('half');
  });

  test('どの区分か決められなければエラー', () => {
    const grades = [{ id: 'half', label: '1年' }, { id: 'full', label: '１年' }];

    expect(parseOne(['山田', 'やまだ', 'A', '1 年'], grades)).toMatchObject({
      gradeOptionId: null,
      errors: [expect.any(String)],
    });
  });
});

/** 仕様: 検証は POST /api/players と同じ規則 */
describe('parsePlayerImport: 入力の誤り', () => {
  test.each<[string, string[], string]>([
    ['名前が空', ['', 'やまだ'], '名前は必須です'],
    ['名前が 9 文字', ['あ'.repeat(9), 'やまだ'], '名前は8文字以内で入力してください'],
    ['よみが空', ['山田', ''], 'よみは必須です'],
    ['よみが漢字', ['山田', '山田'], 'よみはひらがなで入力してください'],
    ['よみが 21 文字', ['山田', 'あ'.repeat(21)], 'よみは20文字以内で入力してください'],
    ['所属かるた会名が 7 文字', ['山田', 'やまだ', '', '', 'あ'.repeat(7)], '所属かるた会は6文字以内で入力してください'],
  ])('%s', (_label, cells, message) => {
    expect(parseOne(cells).errors).toEqual([message]);
  });

  test('1 行に誤りが複数あれば，すべて示す', () => {
    expect(parseOne(['', '', 'Z', '大学生']).errors).toHaveLength(4);
  });
});

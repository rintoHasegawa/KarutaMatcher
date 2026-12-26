import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import type { MatchRecord, PersonalRecords } from '@personal/types/records';
import { toMatchRecord } from '@personal/utils/convert';
import { buildRecordsCsv } from '@personal/utils/csv';

/** 自分（player-1）の対戦の記録を作る（初期値は 2026-03-15 の未記録の個人戦） */
const record = (overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  ...toMatchRecord(createMatch(), 'player-1', new Map()),
  ...overrides,
});

const BOM = '\uFEFF';
const HEADER = '日付,かるた会,試合,結果,枚数差,相手,相手の級,自分の級,団体戦,備考';

const personalRecords = (overrides: Partial<PersonalRecords> = {}): PersonalRecords => ({
  userId: 'user-1',
  today: '2026-12-26',
  clubs: [
    { id: 'club-1', name: '東京会', playerName: '自分' },
    { id: 'club-2', name: '大阪会', playerName: '自分' },
  ],
  unlinkedClubNames: [],
  opponents: [
    { id: 'x', clubId: 'club-1', name: '山田太郎', kana: 'やまだたろう', deleted: false },
  ],
  matches: [],
  rests: [],
  ...overrides,
});

/** 見出しを除いた行（改行を含むマスが無い CSV に限る） */
const rowsOf = (csv: string) => csv.split('\r\n').slice(1, -1);

/** 1 件の対戦だけの CSV の，見出しより後ろ */
const bodyOf = (match: Partial<MatchRecord>, overrides: Partial<PersonalRecords> = {}) => {
  const matches = [record({ clubId: 'club-1', opponentId: 'x', ...match })];
  return buildRecordsCsv(personalRecords({ matches, ...overrides })).slice(
    `${BOM}${HEADER}\r\n`.length,
  );
};

describe('buildRecordsCsv', () => {
  test('先頭に BOM を付け，記録が無ければ見出しだけにする', () => {
    expect(buildRecordsCsv(personalRecords())).toBe(`${BOM}${HEADER}\r\n`);
  });

  test('対戦の項目を見出しの順に出す', () => {
    const match: Partial<MatchRecord> = {
      date: '2026-04-01',
      matchNo: 2,
      result: 'loss',
      cardDiff: 5,
      myRank: 'C',
      opponentRank: 'B',
      teamMatchLabel: '紅 vs 白',
      note: 'メモ',
    };
    expect(bodyOf(match)).toBe('2026-04-01,東京会,2,負け,5,山田太郎,B,C,紅 vs 白,メモ\r\n');
  });

  test('未記録の枚数差は空欄，0 枚差は 0', () => {
    expect(bodyOf({ result: 'unrecorded', cardDiff: null })).toContain(',未記録,,山田太郎,');
    expect(bodyOf({ result: 'win', cardDiff: 0 })).toContain(',勝ち,0,山田太郎,');
  });

  test('すべての会の対戦と休みを混ぜて，新しい順に並べる', () => {
    const csv = buildRecordsCsv(
      personalRecords({
        matches: [
          record({ clubId: 'club-1', date: '2027-01-01', matchNo: 1 }),
          record({ clubId: 'club-1', date: '2026-12-31', matchNo: 10 }),
          record({ clubId: 'club-1', date: '2026-12-31', matchNo: 2 }),
        ],
        rests: [
          { id: 'r1', clubId: 'club-2', date: '2026-12-31', matchNo: 3 },
          { id: 'r2', clubId: 'club-2', date: '2026-01-01', matchNo: 1 },
        ],
      }),
    );
    expect(rowsOf(csv).map((row) => row.split(',').slice(0, 4))).toEqual([
      ['2027-01-01', '東京会', '1', '未記録'],
      ['2026-12-31', '東京会', '10', '未記録'],
      ['2026-12-31', '大阪会', '3', '休み'],
      ['2026-12-31', '東京会', '2', '未記録'],
      ['2026-01-01', '大阪会', '1', '休み'],
    ]);
    // 休みの行も，見出しと同じ列数にする
    expect(rowsOf(csv).every((row) => row.split(',').length === 10)).toBe(true);
  });

  test.each([
    ['=1+1', "'=1+1"],
    ['+81', "'+81"],
    ['-5', "'-5"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['=HYPERLINK("http://example.com","x")', `"'=HYPERLINK(""http://example.com"",""x"")"`],
    ['a,b', '"a,b"'],
    ['「"」', '"「""」"'],
    ['1 行目\n2 行目', '"1 行目\n2 行目"'],
  ])('備考 %j を，数式として実行されない・列が崩れない形にする', (note, expected) => {
    expect(bodyOf({ note }).endsWith(`,${expected}\r\n`)).toBe(true);
  });

  test('相手・かるた会・団体戦の名前の数式も無害にする', () => {
    const body = bodyOf(
      { teamMatchLabel: '@A vs B' },
      {
        clubs: [{ id: 'club-1', name: '=会', playerName: '自分' }],
        opponents: [{ id: 'x', clubId: 'club-1', name: '+相手', kana: '', deleted: false }],
      },
    );
    expect(body).toContain(",'=会,");
    expect(body).toContain(",'+相手,");
    expect(body).toContain(",'@A vs B,");
  });
});

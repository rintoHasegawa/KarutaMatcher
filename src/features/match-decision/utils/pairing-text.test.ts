import { describe, expect, test } from 'vitest';

import { buildPairingSheet, buildPairingText } from './pairing-text';
import type { MatchPair, MatchPlayer, TeamGroup } from './types';

const player = (name: string): MatchPlayer => ({
  id: `id-${name}`,
  name,
  name_kana: 'よみがな',
  rank: 'A',
  grade_option_id: null,
  is_active: true,
  gradeLabel: '区分ラベル',
});

const pair = (name1: string, name2: string, overrides: Partial<MatchPair> = {}): MatchPair => ({
  player1: player(name1),
  player2: player(name2),
  rankDiff: 0,
  note: '',
  ...overrides,
});

const GROUP: TeamGroup = { id: 'g1', team1Name: '東高校', team2Name: '西高校' };
const GROUP2: TeamGroup = { id: 'g2', team1Name: '南高校', team2Name: '北高校' };

const base = {
  date: '2026-12-25',
  matchNo: 3,
  pairs: [pair('山田', '鈴木'), pair('佐藤', '高橋')],
  teamGroups: [] as TeamGroup[],
  restPlayer: null,
};

describe('buildPairingText', () => {
  test('見出し・団体戦・個人戦・休みと未対戦の順に，まとまりの間へ空行を入れる', () => {
    const text = buildPairingText({
      ...base,
      // 個人戦と団体戦のペアが混ざった並びでも，まとまりごとに集める
      pairs: [
        pair('個人1', '個人2'),
        pair('東1', '西1', { teamGroupId: 'g1' }),
        pair('南1', '北1', { teamGroupId: 'g2' }),
        pair('東2', '西2', { teamGroupId: 'g1' }),
      ],
      teamGroups: [GROUP, GROUP2],
      restPlayer: player('休人'),
      unmatchedPlayers: [player('未1'), player('未2')],
    });

    expect(text).toBe(
      [
        '2026年12月25日(金) 第3試合',
        '',
        '【団体戦】東高校 vs 西高校',
        '東1 - 西1',
        '東2 - 西2',
        '',
        '【団体戦】南高校 vs 北高校',
        '南1 - 北1',
        '',
        '【個人戦】',
        '個人1 - 個人2',
        '',
        '休み: 休人',
        '未対戦: 未1、未2',
      ].join('\n'),
    );
  });

  test('団体戦が無ければ【個人戦】の見出しを出さず，休み・未対戦が無ければその行も出さない', () => {
    expect(buildPairingText(base)).toBe('2026年12月25日(金) 第3試合\n\n山田 - 鈴木\n佐藤 - 高橋');
  });

  test('団体戦だけなら【個人戦】のまとまりを出さない', () => {
    const text = buildPairingText({ ...base, pairs: [pair('東1', '西1', { teamGroupId: 'g1' })], teamGroups: [GROUP] });
    expect(text).toBe('2026年12月25日(金) 第3試合\n\n【団体戦】東高校 vs 西高校\n東1 - 西1');
  });

  test.each([
    ['日付', { date: null }, '第3試合\n\n山田 - 鈴木\n佐藤 - 高橋'],
    ['試合番号', { matchNo: null }, '2026年12月25日(金)\n\n山田 - 鈴木\n佐藤 - 高橋'],
    ['日付も試合番号も', { date: null, matchNo: null }, '山田 - 鈴木\n佐藤 - 高橋'],
  ])('%s不明なら，分からない部分だけを省く', (_label, overrides, expected) => {
    expect(buildPairingText({ ...base, ...overrides })).toBe(expected);
  });

  test.each([
    ['2026-01-01', '2026年1月1日(木)'],
    ['2026-12-31', '2026年12月31日(木)'],
    ['2028-02-29', '2028年2月29日(火)'],
    ['2026-12-27', '2026年12月27日(日)'],
  ])('%s の月日はゼロ埋めせず，曜日を付ける', (date, expected) => {
    expect(buildPairingText({ ...base, date }).split('\n')[0]).toBe(`${expected} 第3試合`);
  });

  test.each([
    ['休み', { restPlayer: player('休人') }, '休み: 休人'],
    ['未対戦', { unmatchedPlayers: [player('未1')] }, '未対戦: 未1'],
  ])('%sだけがあれば，最後のまとまりにその行だけを出す', (_label, overrides, expected) => {
    expect(buildPairingText({ ...base, ...overrides }).split('\n\n').at(-1)).toBe(expected);
  });

  test('級差・備考・級・区分・よみは入れない', () => {
    const text = buildPairingText({ ...base, pairs: [pair('山田', '鈴木', { rankDiff: 4, note: '内緒の備考' })] });
    expect(text).toBe('2026年12月25日(金) 第3試合\n\n山田 - 鈴木');
  });
});

describe('buildPairingSheet', () => {
  test('文章と同じ順（団体戦ごと，個人戦，休み，未対戦）で，名前だけを取り出す', () => {
    const sheet = buildPairingSheet({
      ...base,
      pairs: [
        pair('個人1', '個人2', { rankDiff: 4, note: '内緒の備考' }),
        pair('南1', '北1', { teamGroupId: 'g2' }),
        pair('東1', '西1', { teamGroupId: 'g1' }),
      ],
      teamGroups: [GROUP, GROUP2],
      restPlayer: player('休人'),
      unmatchedPlayers: [player('未1'), player('未2')],
    });

    expect(sheet).toEqual({
      heading: '2026年12月25日(金) 第3試合',
      blocks: [
        { key: 'g1', title: '【団体戦】東高校 vs 西高校', pairs: [{ key: 'id-東1-id-西1', name1: '東1', name2: '西1' }] },
        { key: 'g2', title: '【団体戦】南高校 vs 北高校', pairs: [{ key: 'id-南1-id-北1', name1: '南1', name2: '北1' }] },
        { key: 'individual', title: '【個人戦】', pairs: [{ key: 'id-個人1-id-個人2', name1: '個人1', name2: '個人2' }] },
      ],
      others: ['休み: 休人', '未対戦: 未1、未2'],
    });
  });

  test('日付も試合番号も分からなければ見出しは空で，団体戦が無ければ個人戦の見出しは無い', () => {
    const sheet = buildPairingSheet({ ...base, date: null, matchNo: null });
    expect(sheet.heading).toBe('');
    expect(sheet.blocks.map((b) => b.title)).toEqual([null]);
    expect(sheet.others).toEqual([]);
  });
});

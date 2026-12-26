import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import { createPlayer } from '@/test-utils/fixtures/player';
import { createSeededRandom } from '@/test-utils/seeded-random';
import type { Match } from '@/types/tables';
import { calculateStatistics } from '@/utils/statistics-calculator';
import type { MatchRecord, Opponent, RestRecord } from '@personal/types/records';
import { isOwnMatch, toMatchRecord } from '@personal/utils/convert';
import { summarizeOpponents } from '@personal/utils/opponents';
import { groupByDay } from '@personal/utils/practice-days';
import { calculateOwnStatistics, summarize, summarizeBy } from '@personal/utils/summary';
import { monthlyTrend } from '@personal/utils/trend';

/** 自分（player-1）の対戦の記録を作る（初期値は 2026-03-15 の未記録の個人戦） */
const record = (overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  ...toMatchRecord(createMatch(), 'player-1', new Map()),
  ...overrides,
});

const repeat = (count: number, overrides: Partial<MatchRecord>) =>
  Array.from({ length: count }, () => record(overrides));

describe('summarize', () => {
  test('対戦が無ければすべて 0', () => {
    expect(summarize([])).toEqual({ matches: 0, wins: 0, losses: 0, unrecorded: 0, winRate: 0 });
  });

  test('未記録は対戦数に含め，勝率の分母には含めない', () => {
    const records = [
      ...repeat(2, { result: 'win' }),
      record({ result: 'loss' }),
      ...repeat(3, { result: 'unrecorded' }),
    ];
    expect(summarize(records)).toEqual({
      matches: 6,
      wins: 2,
      losses: 1,
      unrecorded: 3,
      winRate: 66.7,
    });
  });

  test('団体戦も個人戦と同じ 1 対戦として数える', () => {
    const records = [
      record({ result: 'win', teamMatchLabel: '紅 vs 白' }),
      record({ result: 'loss' }),
    ];
    expect(summarize(records)).toMatchObject({ matches: 2, wins: 1, losses: 1, winRate: 50 });
  });

  test('複数の会は，会ごとの勝率を平均せず全試合から計算する', () => {
    // 会 1 は 1 勝 0 敗（100%），会 2 は 1 勝 3 敗（25%）．平均なら 62.5%
    const records = [
      record({ clubId: 'club-1', result: 'win' }),
      record({ clubId: 'club-2', result: 'win' }),
      ...repeat(3, { clubId: 'club-2', result: 'loss' }),
    ];
    expect(summarize(records).winRate).toBe(40);
  });
});

describe('summarizeBy', () => {
  test('項目ごとに分け，最初に出てきた順に並べる', () => {
    const records = [
      record({ clubId: 'b', result: 'win' }),
      record({ clubId: 'a', result: 'loss' }),
      record({ clubId: 'b', result: 'unrecorded' }),
    ];
    const groups = summarizeBy(records, (r) => r.clubId);
    expect(groups.map((g) => g.key)).toEqual(['b', 'a']);
    expect(groups[0].summary).toMatchObject({ matches: 2, wins: 1, unrecorded: 1, winRate: 100 });
    expect(groups[1].summary).toMatchObject({ matches: 1, losses: 1, winRate: 0 });
  });
});

describe('calculateOwnStatistics', () => {
  test('対戦が無ければ null', () => {
    expect(calculateOwnStatistics([])).toBeNull();
  });

  test('級別は，対戦した時点の相手の級で分ける（同じ相手でも級が変われば別に数える）', () => {
    const records = [
      record({ opponentId: 'x', opponentRank: 'B', result: 'loss' }),
      record({ opponentId: 'x', opponentRank: 'C', result: 'win' }),
    ];
    expect(calculateOwnStatistics(records)?.gradeStats).toEqual([
      { rank: 'B', matches: 1, wins: 0, winRate: 0 },
      { rank: 'C', matches: 1, wins: 1, winRate: 100 },
    ]);
  });

  test('削除済みの相手との対戦も数え，削除済みの印を残す', () => {
    const opponent: Opponent = {
      id: 'x',
      clubId: 'club-1',
      name: '山田太郎',
      kana: 'やまだたろう',
      deleted: true,
    };
    const stats = calculateOwnStatistics([record({ opponentId: 'x', result: 'win' })], [opponent]);
    expect(stats?.headToHead).toEqual([
      {
        opponentId: 'x',
        opponentName: '山田太郎',
        opponentDeleted: true,
        matches: 1,
        wins: 1,
        losses: 0,
      },
    ]);
  });
});

/** 仕様「数え方」: かるた会アプリの統計を再利用し，同じ値になるようにする */
describe('かるた会アプリの calculateStatistics と同じ値になる', () => {
  const ME = 'me';
  const players = [ME, 'p1', 'p2', 'p3', 'p4'].map((id) =>
    createPlayer({ id, name: id, name_kana: id, deleted_at: id === 'p4' ? '2026-01-01' : null }),
  );

  /** 自分がどちら側にもなり，他人同士の対戦・未記録・級の変化・団体戦も混ざった対戦を作る */
  function randomClub(seed: number) {
    const random = createSeededRandom(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
    const randomDate = () => `2026-0${pick([1, 3, 4, 5])}-${pick(['01', '15', '28'])}`;
    const matches: Match[] = Array.from({ length: 80 }, (_, i) => {
      const player1 = pick(players).id;
      const player2 = pick(players.filter((p) => p.id !== player1)).id;
      return createMatch({
        id: `m${i}`,
        date: randomDate(),
        match_no: i,
        player1_id: player1,
        player2_id: player2,
        player1_rank: pick(['A', 'B', 'C']),
        player2_rank: pick(['A', 'B', 'C']),
        winner_id: pick([player1, player2, null]),
        team_match_id: pick([null, null, 't1']),
      });
    });
    const restDates = Array.from({ length: 6 }, randomDate);
    return { matches, restDates };
  }

  test.each([1, 2, 3, 4, 5])('対戦と休みが混ざった記録（種 %i）', (seed) => {
    const { matches, restDates } = randomClub(seed);
    const [expected] = calculateStatistics(
      matches,
      players,
      (p) => p.id === ME,
      restDates.map((date) => ({ player_id: ME, date })),
    );

    const teams = new Map([['t1', { team1_name: '紅', team2_name: '白' }]]);
    const records = matches
      .filter((m) => isOwnMatch(m, ME))
      .map((m) => toMatchRecord(m, ME, teams));
    const rests: RestRecord[] = restDates.map((date, i) => ({
      id: `r${i}`,
      clubId: 'test-org-id',
      date,
      matchNo: i,
    }));

    // 前提: 両側・全種類の結果が入っている（空の比較で通らないようにする）
    const own = matches.filter((m) => isOwnMatch(m, ME));
    expect(own.some((m) => m.player1_id === ME) && own.some((m) => m.player2_id === ME)).toBe(true);
    expect(expected.wins * expected.losses * expected.unrecorded).toBeGreaterThan(0);

    expect(summarize(records)).toEqual({
      matches: expected.matchesPlayed,
      wins: expected.wins,
      losses: expected.losses,
      unrecorded: expected.unrecorded,
      winRate: expected.winRate,
    });
    expect(groupByDay(records, rests)).toHaveLength(expected.attendanceDays);
    expect(calculateOwnStatistics(records)?.gradeStats).toEqual(expected.gradeStats);

    const monthly = monthlyTrend(records)
      .filter(({ summary }) => summary.matches > 0)
      .map(({ key, summary }) => [key, summary.matches, summary.wins, summary.winRate]);
    expect(monthly).toEqual(
      expected.monthlyStats
        .filter((m) => m.matchesPlayed > 0)
        .map((m) => [m.month, m.matchesPlayed, m.wins, m.winRate]),
    );

    const versus = summarizeOpponents(records, []).flatMap(({ opponent, summary }) =>
      summary.wins + summary.losses > 0 ? [[opponent.id, summary.wins, summary.losses]] : [],
    );
    expect(versus.sort()).toEqual(
      expected.headToHead.map((h) => [h.opponentId, h.wins, h.losses]).sort(),
    );
  });
});

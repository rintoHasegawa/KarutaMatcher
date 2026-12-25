// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import { createPlayer } from '@/test-utils/fixtures/player';

import { calculateStatistics } from './statistics-calculator';

const player1 = createPlayer({ id: 'p1', name: '山田太郎', rank: 'A' });
const player2 = createPlayer({ id: 'p2', name: '鈴木花子', rank: 'B' });
const player3 = createPlayer({ id: 'p3', name: '佐藤次郎', rank: 'C' });

describe('calculateStatistics', () => {
  test('空の対戦データの場合、空配列を返す', () => {
    const result = calculateStatistics([], [player1, player2]);
    expect(result).toEqual([]);
  });

  test('勝者未記録の対戦のみの場合、勝率は0', () => {
    const matches = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: null }),
    ];
    const result = calculateStatistics(matches, [player1, player2]);

    expect(result).toHaveLength(2);
    const stat1 = result.find((s) => s.playerId === 'p1')!;
    expect(stat1.matchesPlayed).toBe(1);
    expect(stat1.wins).toBe(0);
    expect(stat1.losses).toBe(0);
    expect(stat1.unrecorded).toBe(1);
    expect(stat1.winRate).toBe(0);
  });

  test('勝敗を正しく集計する', () => {
    const matches = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: 'p1', card_diff: 5 }),
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: 'p2', card_diff: 3 }),
      createMatch({ player1_id: 'p1', player2_id: 'p3', player1_rank: 'A', player2_rank: 'C', winner_id: 'p1', card_diff: 10 }),
    ];
    const result = calculateStatistics(matches, [player1, player2, player3]);

    const stat1 = result.find((s) => s.playerId === 'p1')!;
    expect(stat1.matchesPlayed).toBe(3);
    expect(stat1.wins).toBe(2);
    expect(stat1.losses).toBe(1);
    expect(stat1.winRate).toBe(66.7);

    const stat2 = result.find((s) => s.playerId === 'p2')!;
    expect(stat2.matchesPlayed).toBe(2);
    expect(stat2.wins).toBe(1);
    expect(stat2.losses).toBe(1);
    expect(stat2.winRate).toBe(50);
  });

  test('直接対決統計が正しく計算される', () => {
    const matches = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: 'p1' }),
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: 'p1' }),
      createMatch({ player1_id: 'p2', player2_id: 'p1', player1_rank: 'B', player2_rank: 'A', winner_id: 'p2' }),
    ];
    const result = calculateStatistics(matches, [player1, player2]);

    const stat1 = result.find((s) => s.playerId === 'p1')!;
    const h2h = stat1.headToHead.find((h) => h.opponentId === 'p2')!;
    expect(h2h.matches).toBe(3);
    expect(h2h.wins).toBe(2);
    expect(h2h.losses).toBe(1);
  });

  test('級別勝率が正しく計算される', () => {
    const matches = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: 'p1' }),
      createMatch({ player1_id: 'p1', player2_id: 'p3', player1_rank: 'A', player2_rank: 'C', winner_id: 'p3' }),
    ];
    const result = calculateStatistics(matches, [player1, player2, player3]);

    const stat1 = result.find((s) => s.playerId === 'p1')!;

    const vsB = stat1.gradeStats.find((g) => g.rank === 'B')!;
    expect(vsB.matches).toBe(1);
    expect(vsB.wins).toBe(1);
    expect(vsB.winRate).toBe(100);

    const vsC = stat1.gradeStats.find((g) => g.rank === 'C')!;
    expect(vsC.matches).toBe(1);
    expect(vsC.wins).toBe(0);
    expect(vsC.winRate).toBe(0);
  });

  test('対戦数の降順でソートされる', () => {
    const matches = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: 'p1' }),
      createMatch({ player1_id: 'p1', player2_id: 'p3', player1_rank: 'A', player2_rank: 'C', winner_id: 'p1' }),
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: 'p2' }),
    ];
    const result = calculateStatistics(matches, [player1, player2, player3]);

    expect(result[0].playerId).toBe('p1'); // 3試合
    expect(result[1].playerId).toBe('p2'); // 2試合
    expect(result[2].playerId).toBe('p3'); // 1試合
  });

  test('削除済み選手も統計に含まれる', () => {
    const deletedPlayer = createPlayer({
      id: 'p-deleted',
      name: '削除済み太郎',
      rank: 'D',
      deleted_at: '2026-01-01T00:00:00Z',
    });
    const matches = [
      createMatch({ player1_id: 'p1', player2_id: 'p-deleted', player1_rank: 'A', player2_rank: 'D', winner_id: 'p1' }),
    ];
    const result = calculateStatistics(matches, [player1, deletedPlayer]);

    expect(result).toHaveLength(2);
    const deletedStat = result.find((s) => s.playerId === 'p-deleted')!;
    expect(deletedStat.playerName).toBe('削除済み太郎');
    expect(deletedStat.matchesPlayed).toBe(1);
  });

  test('選手マスタにない選手はスキップされる', () => {
    const matches = [
      createMatch({ player1_id: 'p1', player2_id: 'unknown-id', player1_rank: 'A', player2_rank: 'F', winner_id: 'p1' }),
    ];
    const result = calculateStatistics(matches, [player1]);

    expect(result.find((s) => s.playerId === 'unknown-id')).toBeUndefined();
    expect(result).toHaveLength(1);
    expect(result[0].playerId).toBe('p1');
  });

  test('記録済みと未記録が混在する場合の集計', () => {
    const matches = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: 'p1' }),
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: null }),
    ];
    const result = calculateStatistics(matches, [player1, player2]);

    const stat1 = result.find((s) => s.playerId === 'p1')!;
    expect(stat1.matchesPlayed).toBe(2);
    expect(stat1.wins).toBe(1);
    expect(stat1.losses).toBe(0);
    expect(stat1.unrecorded).toBe(1);
    expect(stat1.winRate).toBe(100); // 記録済み1試合中1勝 = 100%
  });

  // 仕様（SPEC_01「統計画面」）: 選手ごとに isDeleted，直接対決の相手ごとに opponentDeleted を返す
  describe('削除済みの選手の判別（isDeleted / opponentDeleted）', () => {
    const deleted = createPlayer({ id: 'pd', name: '削除太郎', rank: 'C', deleted_at: '2026-01-01T00:00:00Z' });

    test('削除済みの選手は isDeleted: true，削除されていない選手は false', () => {
      const matches = [
        createMatch({ player1_id: 'p1', player2_id: 'pd', player1_rank: 'A', player2_rank: 'C', winner_id: 'p1' }),
      ];
      const result = calculateStatistics(matches, [player1, deleted]);

      expect(result.find((s) => s.playerId === 'pd')!.isDeleted).toBe(true);
      expect(result.find((s) => s.playerId === 'p1')!.isDeleted).toBe(false);
    });

    test('直接対決の相手が削除済みなら opponentDeleted: true，相手名は削除済み選手の名前', () => {
      const matches = [
        createMatch({ player1_id: 'p1', player2_id: 'pd', player1_rank: 'A', player2_rank: 'C', winner_id: 'p1' }),
        createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', winner_id: 'p2' }),
      ];
      const result = calculateStatistics(matches, [player1, player2, deleted]);

      const h2h = result.find((s) => s.playerId === 'p1')!.headToHead;
      expect(h2h.find((h) => h.opponentId === 'pd')).toMatchObject({ opponentName: '削除太郎', opponentDeleted: true });
      expect(h2h.find((h) => h.opponentId === 'p2')).toMatchObject({ opponentName: '鈴木花子', opponentDeleted: false });

      // 削除済み選手側から見た相手（削除されていない）は false
      const fromDeleted = result.find((s) => s.playerId === 'pd')!.headToHead;
      expect(fromDeleted.find((h) => h.opponentId === 'p1')!.opponentDeleted).toBe(false);
    });

    test('直接対決の相手が選手マスタに無い（不明）ときは opponentDeleted: false', () => {
      const matches = [
        createMatch({ player1_id: 'p1', player2_id: 'p-unknown', player1_rank: 'A', player2_rank: 'C', winner_id: 'p1' }),
      ];
      const result = calculateStatistics(matches, [player1]);

      const h2h = result.find((s) => s.playerId === 'p1')!.headToHead;
      expect(h2h.find((h) => h.opponentId === 'p-unknown')).toMatchObject({ opponentName: '不明', opponentDeleted: false });
    });
  });

  // 仕様（SPEC_01「統計画面」）: 月ごとの対戦数・勝敗・勝率．対戦数は未記録を含み，勝率は記録済みだけで計算．新しい月が上
  describe('月別（monthlyStats）', () => {
    const played = (date: string, winner_id: string | null, opponent = 'p2') =>
      createMatch({ date, player1_id: 'p1', player2_id: opponent, winner_id });

    test('月ごとに集計し，対戦数は未記録を含み，勝率は記録済みだけで計算する．新しい月が先', () => {
      const matches = [
        played('2026-02-28', 'p2'),
        played('2027-01-01', null),
        played('2026-12-01', 'p1'),
        played('2026-12-15', null),
        played('2026-12-31', 'p1'),
        played('2026-12-31', 'p3', 'p3'),
        played('2025-12-31', 'p1'),
      ];
      const result = calculateStatistics(matches, [player1, player2, player3]);

      expect(result.find((s) => s.playerId === 'p1')!.monthlyStats).toEqual([
        { month: '2027-01', matchesPlayed: 1, wins: 0, losses: 0, winRate: 0, attendanceDays: 1, rests: 0 },
        { month: '2026-12', matchesPlayed: 4, wins: 2, losses: 1, winRate: 66.7, attendanceDays: 3, rests: 0 },
        { month: '2026-02', matchesPlayed: 1, wins: 0, losses: 1, winRate: 0, attendanceDays: 1, rests: 0 },
        { month: '2025-12', matchesPlayed: 1, wins: 1, losses: 0, winRate: 100, attendanceDays: 1, rests: 0 },
      ]);
      // 相手側（p3）からは勝敗が逆になり，自分の出ていない対戦は数えない
      expect(result.find((s) => s.playerId === 'p3')!.monthlyStats).toEqual([
        { month: '2026-12', matchesPlayed: 1, wins: 1, losses: 0, winRate: 100, attendanceDays: 1, rests: 0 },
      ]);
    });

    test('月別の合計は，選手の合計と一致する', () => {
      const matches = [played('2026-11-30', 'p1'), played('2026-12-01', 'p2'), played('2026-12-02', null)];
      for (const s of calculateStatistics(matches, [player1, player2])) {
        const sum = (key: 'matchesPlayed' | 'wins' | 'losses') => s.monthlyStats.reduce((n, m) => n + m[key], 0);
        expect([sum('matchesPlayed'), sum('wins'), sum('losses')]).toEqual([s.matchesPlayed, s.wins, s.losses]);
      }
    });
  });

  // 仕様（SPEC_01「統計画面」）: 参加日数は対戦か休みの記録がある日の数，休みは休みの記録の回数
  describe('参加日数と休み（attendanceDays / rests）', () => {
    const played = (date: string, winner_id: string | null = 'p1') =>
      createMatch({ date, player1_id: 'p1', player2_id: 'p2', winner_id });
    const rest = (date: string, player_id = 'p1') => ({ player_id, date });
    const everyone = () => true;
    const calculate = (matches: ReturnType<typeof played>[], rests: ReturnType<typeof rest>[]) =>
      calculateStatistics(matches, [player1, player2, player3], everyone, rests);

    test('同じ日の複数の対戦・休みは 1 日と数え，休みは回数で数える', () => {
      const result = calculate(
        [played('2026-12-01'), played('2026-12-01', null), played('2026-12-05', 'p2')],
        [rest('2026-12-01'), rest('2026-12-01'), rest('2026-12-10'), rest('2026-12-20', 'p2')],
      );

      // p1: 1 日（対戦 2・休み 2），5 日（対戦），10 日（休み）
      expect(result.find((s) => s.playerId === 'p1')).toMatchObject({ matchesPlayed: 3, attendanceDays: 3, rests: 3 });
      expect(result.find((s) => s.playerId === 'p2')).toMatchObject({ matchesPlayed: 3, attendanceDays: 3, rests: 1 });
    });

    test('休みだけの選手も，対戦数 0 の成績として最後に出す', () => {
      const result = calculate([played('2026-12-01')], [rest('2026-12-01', 'p3'), rest('2026-12-02', 'p3')]);

      expect(result.map((s) => s.playerId)).toEqual(['p1', 'p2', 'p3']);
      expect(result[2]).toMatchObject({
        matchesPlayed: 0, wins: 0, losses: 0, unrecorded: 0, winRate: 0, attendanceDays: 2, rests: 2,
        headToHead: [], gradeStats: [],
      });
    });

    test('月別にも月ごとの参加日数・休みを出し，休みだけの月も新しい順に並べる', () => {
      const result = calculate(
        [played('2026-12-31'), played('2026-10-01')],
        [rest('2026-12-31'), rest('2027-01-01'), rest('2026-11-30'), rest('2026-11-30')],
      );

      expect(result.find((s) => s.playerId === 'p1')!.monthlyStats).toEqual([
        { month: '2027-01', matchesPlayed: 0, wins: 0, losses: 0, winRate: 0, attendanceDays: 1, rests: 1 },
        { month: '2026-12', matchesPlayed: 1, wins: 1, losses: 0, winRate: 100, attendanceDays: 1, rests: 1 },
        { month: '2026-11', matchesPlayed: 0, wins: 0, losses: 0, winRate: 0, attendanceDays: 1, rests: 2 },
        { month: '2026-10', matchesPlayed: 1, wins: 1, losses: 0, winRate: 100, attendanceDays: 1, rests: 0 },
      ]);
    });

    test('月別の参加日数・休みの合計は，選手の合計と一致する', () => {
      const result = calculate(
        [played('2026-11-30'), played('2026-12-01'), played('2026-12-01')],
        [rest('2026-11-30'), rest('2026-12-02'), rest('2026-12-02', 'p2'), rest('2027-01-01', 'p3')],
      );
      expect(result).toHaveLength(3);
      for (const s of result) {
        const sum = (key: 'attendanceDays' | 'rests') => s.monthlyStats.reduce((n, m) => n + m[key], 0);
        expect([sum('attendanceDays'), sum('rests')]).toEqual([s.attendanceDays, s.rests]);
      }
    });

    test('表示の対象でない選手・選手マスタに無い選手は，休みがあっても出さない', () => {
      const result = calculateStatistics([], [player1, player2], (p) => p.id !== 'p2', [
        rest('2026-12-01'), rest('2026-12-01', 'p2'), rest('2026-12-01', 'unknown-id'),
      ]);
      expect(result.map((s) => s.playerId)).toEqual(['p1']);
    });
  });

  describe('未記録の相手（unrecordedOpponents）', () => {
    const played = (player1_id: string, player2_id: string, winner_id: string | null) =>
      createMatch({ player1_id, player2_id, winner_id });

    test('未記録は相手ごとに数え，直接対決には記録済みの対戦だけを数える', () => {
      const result = calculateStatistics(
        [played('p1', 'p2', 'p1'), played('p1', 'p2', null), played('p2', 'p1', null), played('p3', 'p1', null)],
        [player1, player2, player3],
      );
      const [s1, s2, s3] = ['p1', 'p2', 'p3'].map((id) => result.find((s) => s.playerId === id)!);

      expect(s1.unrecordedOpponents).toHaveLength(2);
      expect(s1.unrecordedOpponents).toEqual(
        expect.arrayContaining([{ opponentId: 'p2', matches: 2 }, { opponentId: 'p3', matches: 1 }]),
      );
      expect(s1.headToHead).toEqual([
        { opponentId: 'p2', opponentName: '鈴木花子', opponentDeleted: false, matches: 1, wins: 1, losses: 0 },
      ]);
      expect(s2.unrecordedOpponents).toEqual([{ opponentId: 'p1', matches: 2 }]);
      expect(s3.unrecordedOpponents).toEqual([{ opponentId: 'p1', matches: 1 }]);
      expect(s3.headToHead).toEqual([]);
    });

    test('未記録の対戦が無い選手では，項目自体を省く', () => {
      const result = calculateStatistics([played('p1', 'p2', 'p1')], [player1, player2]);
      expect(result).toHaveLength(2);
      for (const s of result) expect(s).not.toHaveProperty('unrecordedOpponents');
    });
  });
});

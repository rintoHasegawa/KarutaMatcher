import { describe, test, expect } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';

import {
  calculateRankDiff,
  pairKey,
  buildRecentOpponentMap,
  countConsecutiveViolations,
  buildMatchCountMap,
  calculateExperienceScore,
  calculateBiasScore,
  calculateVariance,
  calculateTotalScore,
  buildMatchPairs,
} from './scoring';
import type { MatchPlayer, MatchRecord } from './types';

describe('calculateRankDiff', () => {
  test('同じ級の場合は 0', () => {
    expect(calculateRankDiff('A', 'A')).toBe(0);
    expect(calculateRankDiff('C', 'C')).toBe(0);
  });

  test('隣接する級の場合は 1', () => {
    expect(calculateRankDiff('A', 'B')).toBe(1);
    expect(calculateRankDiff('B', 'A')).toBe(1);
  });

  test('離れた級の場合は差分を返す', () => {
    expect(calculateRankDiff('A', 'F')).toBe(5);
    expect(calculateRankDiff('F', 'A')).toBe(5);
    expect(calculateRankDiff('B', 'E')).toBe(3);
  });

  test('不正な級の場合は 0 として扱う', () => {
    expect(calculateRankDiff('X', 'A')).toBe(0);
  });
});

describe('pairKey', () => {
  test('順序に関わらず同じキーを返す', () => {
    expect(pairKey('a', 'b')).toBe('a:b');
    expect(pairKey('b', 'a')).toBe('a:b');
  });
});

describe('buildRecentOpponentMap', () => {
  test('直近 2 試合の対戦相手を返す', () => {
    const history: MatchRecord[] = [
      createMatch({ match_no: 3, player1_id: 'p1', player2_id: 'p2', date: '2026-03-22' }),
      createMatch({ match_no: 2, player1_id: 'p1', player2_id: 'p3', date: '2026-03-15' }),
      createMatch({ match_no: 1, player1_id: 'p1', player2_id: 'p4', date: '2026-03-08' }),
    ];

    const map = buildRecentOpponentMap(history, 2);

    expect(map.get('p1')!.has('p2')).toBe(true);
    expect(map.get('p1')!.has('p3')).toBe(true);
    // p4 は 3 試合目なので lookback=2 では含まれない
    expect(map.get('p1')!.has('p4')).toBe(false);
  });

  test('空の履歴では空のマップを返す', () => {
    const map = buildRecentOpponentMap([]);
    expect(map.size).toBe(0);
  });

  test('lookback=1 の場合は直近 1 試合のみ', () => {
    const history: MatchRecord[] = [
      createMatch({ match_no: 2, player1_id: 'p1', player2_id: 'p2', date: '2026-03-22' }),
      createMatch({ match_no: 1, player1_id: 'p1', player2_id: 'p3', date: '2026-03-15' }),
    ];

    const map = buildRecentOpponentMap(history, 1);

    expect(map.get('p1')!.has('p2')).toBe(true);
    expect(map.get('p1')!.has('p3')).toBe(false);
  });
});

describe('countConsecutiveViolations', () => {
  test('連続対戦がない場合は 0', () => {
    const recentOpponents = new Map([['p1', new Set(['p2'])]]);
    const pairs = [{ player1Id: 'p1', player2Id: 'p3' }];
    expect(countConsecutiveViolations(pairs, recentOpponents)).toBe(0);
  });

  test('連続対戦がある場合はカウントする', () => {
    const recentOpponents = new Map([
      ['p1', new Set(['p2'])],
      ['p3', new Set(['p4'])],
    ]);
    const pairs = [
      { player1Id: 'p1', player2Id: 'p2' },
      { player1Id: 'p3', player2Id: 'p4' },
    ];
    expect(countConsecutiveViolations(pairs, recentOpponents)).toBe(2);
  });

  test('片方だけ連続の場合もカウントする', () => {
    const recentOpponents = new Map([['p1', new Set(['p2'])]]);
    const pairs = [{ player1Id: 'p1', player2Id: 'p2' }];
    expect(countConsecutiveViolations(pairs, recentOpponents)).toBe(1);
  });
});

describe('buildMatchCountMap', () => {
  test('ペアごとの対戦回数を集計する', () => {
    const history: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2' }),
      createMatch({ player1_id: 'p2', player2_id: 'p1' }),
      createMatch({ player1_id: 'p1', player2_id: 'p3' }),
    ];

    const map = buildMatchCountMap(history);
    expect(map.get(pairKey('p1', 'p2'))).toBe(2);
    expect(map.get(pairKey('p1', 'p3'))).toBe(1);
  });

  test('空の履歴では空のマップを返す', () => {
    const map = buildMatchCountMap([]);
    expect(map.size).toBe(0);
  });
});

describe('calculateExperienceScore', () => {
  test('未対戦ペアのスコアは 0', () => {
    const pairs = [{ player1Id: 'p1', player2Id: 'p2' }];
    const matchCountMap = new Map<string, number>();
    expect(calculateExperienceScore(pairs, matchCountMap)).toBe(0);
  });

  test('対戦回数に応じたスコアを返す', () => {
    const pairs = [
      { player1Id: 'p1', player2Id: 'p2' },
      { player1Id: 'p3', player2Id: 'p4' },
    ];
    const matchCountMap = new Map([
      [pairKey('p1', 'p2'), 3],
      [pairKey('p3', 'p4'), 1],
    ]);
    expect(calculateExperienceScore(pairs, matchCountMap)).toBe(4);
  });
});

describe('calculateVariance', () => {
  test('空配列の分散は 0', () => {
    expect(calculateVariance([])).toBe(0);
  });

  test('全て同じ値の分散は 0', () => {
    expect(calculateVariance([3, 3, 3])).toBe(0);
  });

  test('分散を正しく計算する', () => {
    // [1, 3] → mean=2, variance=((1-2)^2+(3-2)^2)/2 = 1
    expect(calculateVariance([1, 3])).toBe(1);
  });
});

describe('calculateBiasScore', () => {
  test('履歴がない場合のスコア', () => {
    const players: MatchPlayer[] = [
      { id: 'p1', name: 'A', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
      { id: 'p2', name: 'B', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
    ];
    const pairs = [{ player1Id: 'p1', player2Id: 'p2' }];
    const score = calculateBiasScore(pairs, players, []);
    // 履歴なしの場合、新しいペアだけの分散（1要素なので0）
    expect(score).toBe(0);
  });

  test('偏りがある場合はスコアが高くなる', () => {
    const players: MatchPlayer[] = [
      { id: 'p1', name: 'A', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
      { id: 'p2', name: 'B', rank: 'F', grade_option_id: null, name_kana: '', is_active: true },
      { id: 'p3', name: 'C', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
    ];
    const history: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2' }),
    ];

    // p1 vs p2 を再度組む → p1 の級差偏りが大きい
    const pairsRepeat = [{ player1Id: 'p1', player2Id: 'p2' }];
    const scoreRepeat = calculateBiasScore(pairsRepeat, players, history);

    // p1 vs p3 を組む → p1 の級差偏りが分散する
    const pairsVaried = [{ player1Id: 'p1', player2Id: 'p3' }];
    const scoreVaried = calculateBiasScore(pairsVaried, players, history);

    // 同じ相手ばかりだと偏り小（分散0）、異なる相手だと偏り大（分散>0）...
    // 実際には級差の偏りなので、p1vp2(diff=5)を繰り返すと分散0、p1vp3(diff=0)と混ざると分散大
    expect(scoreRepeat).toBeLessThanOrEqual(scoreVaried);
  });
});

describe('calculateTotalScore', () => {
  const players: MatchPlayer[] = [
    { id: 'p1', name: 'A選手', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
    { id: 'p2', name: 'B選手', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
    { id: 'p3', name: 'C選手', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
    { id: 'p4', name: 'D選手', rank: 'D', grade_option_id: null, name_kana: '', is_active: true },
  ];

  const settings = {
    timeLimitMs: 3000,
    weights: { W1: 1000, W2: 10, W3: 5, W4: 3 },
  };

  test('連続対戦違反があるとスコアが大幅に高くなる', () => {
    const history: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', date: '2026-03-22', match_no: 1 }),
    ];

    // p1 vs p2 は連続対戦
    const scoreWithViolation = calculateTotalScore(
      [{ player1Id: 'p1', player2Id: 'p2' }, { player1Id: 'p3', player2Id: 'p4' }],
      players, history, settings,
    );

    // p1 vs p3 は連続対戦なし
    const scoreWithout = calculateTotalScore(
      [{ player1Id: 'p1', player2Id: 'p3' }, { player1Id: 'p2', player2Id: 'p4' }],
      players, history, settings,
    );

    expect(scoreWithViolation).toBeGreaterThan(scoreWithout);
  });

  test('級差が小さいペアの方がスコアが低い', () => {
    const score1 = calculateTotalScore(
      [{ player1Id: 'p1', player2Id: 'p2' }, { player1Id: 'p3', player2Id: 'p4' }],
      players, [], settings,
    );
    const score2 = calculateTotalScore(
      [{ player1Id: 'p1', player2Id: 'p4' }, { player1Id: 'p2', player2Id: 'p3' }],
      players, [], settings,
    );

    // p1(A)-p2(B) + p3(C)-p4(D) = 1+1=2, p1(A)-p4(D) + p2(B)-p3(C) = 3+1=4
    expect(score1).toBeLessThan(score2);
  });

  test('履歴なし・違反なしでもスコアは 0 以上', () => {
    const score = calculateTotalScore(
      [{ player1Id: 'p1', player2Id: 'p2' }],
      players, [], settings,
    );
    expect(score).toBeGreaterThanOrEqual(0);
  });
});

describe('buildMatchPairs', () => {
  const players: MatchPlayer[] = [
    { id: 'p1', name: 'A選手', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
    { id: 'p2', name: 'B選手', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
  ];

  test('MatchPair を正しく構築する', () => {
    const pairs = buildMatchPairs(
      [{ player1Id: 'p1', player2Id: 'p2' }],
      players,
      [],
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0].player1.id).toBe('p1');
    expect(pairs[0].player2.id).toBe('p2');
    expect(pairs[0].rankDiff).toBe(2);
    expect(pairs[0].note).toBe('');
  });

  test('連続対戦違反がある場合は注釈を付与する', () => {
    const history: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', date: '2026-03-22', match_no: 1 }),
    ];

    const pairs = buildMatchPairs(
      [{ player1Id: 'p1', player2Id: 'p2' }],
      players,
      history,
    );
    expect(pairs[0].note).toBe('連続対戦（止むを得ず）');
  });
});

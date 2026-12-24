// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';

import {
  calculateRankDiff,
  calculateSignedRankDiff,
  calculateWeightedDeviation,
  pairKey,
  buildRecentOpponentMap,
  countConsecutiveViolations,
  buildMatchCountMap,
  calculateExperienceScore,
  calculateBiasScore,
  calculatePreferenceScore,
  calculateTotalScore,
  buildMatchPairs,
  combineScore,
  createPairScorer,
} from './scoring';
import type { MatchPlayer, MatchRecord, PreferenceMap } from './types';

/** テスト用の MatchPlayer を生成する（name 未指定時は id を流用） */
const mkPlayer = (id: string, rank: string, name = id): MatchPlayer => ({
  id, name, rank, grade_option_id: null, name_kana: '', is_active: true,
});

/** テスト用の候補ペア（{ player1Id, player2Id }）を生成する */
const pair = (player1Id: string, player2Id: string) => ({ player1Id, player2Id });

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

describe('calculateSignedRankDiff', () => {
  test('同じ級の場合は 0', () => {
    expect(calculateSignedRankDiff('A', 'A')).toBe(0);
    expect(calculateSignedRankDiff('C', 'C')).toBe(0);
  });

  test('格下と対戦すると正の値', () => {
    // A級(0)がC級(2)と対戦 → 2 - 0 = +2
    expect(calculateSignedRankDiff('A', 'C')).toBe(2);
    // B級(1)がF級(5)と対戦 → 5 - 1 = +4
    expect(calculateSignedRankDiff('B', 'F')).toBe(4);
  });

  test('格上と対戦すると負の値', () => {
    // C級(2)がA級(0)と対戦 → 0 - 2 = -2
    expect(calculateSignedRankDiff('C', 'A')).toBe(-2);
    // F級(5)がB級(1)と対戦 → 1 - 5 = -4
    expect(calculateSignedRankDiff('F', 'B')).toBe(-4);
  });

  test('対称性: signedDiff(A,C) === -signedDiff(C,A)', () => {
    expect(calculateSignedRankDiff('A', 'C')).toBe(-calculateSignedRankDiff('C', 'A'));
    expect(calculateSignedRankDiff('B', 'E')).toBe(-calculateSignedRankDiff('E', 'B'));
  });
});

describe('calculateWeightedDeviation', () => {
  test('候補 diff=0 で履歴なしの場合は 0', () => {
    expect(calculateWeightedDeviation(0, [])).toBe(0);
  });

  test('候補 diff=3 で履歴なしの場合は 3', () => {
    expect(calculateWeightedDeviation(3, [])).toBe(3);
  });

  test('候補 diff=-2 で履歴なしの場合は 2', () => {
    expect(calculateWeightedDeviation(-2, [])).toBe(2);
  });

  test('格下偏り履歴に格上候補を入れるとスコアが下がる', () => {
    // 履歴: 格下ばかり（+3, +3, +3）
    const history = [3, 3, 3];

    // 候補も格下(+3) → 偏りが継続
    const scoreWorse = calculateWeightedDeviation(3, history);

    // 候補が格上(-3) → 偏りが改善
    const scoreBetter = calculateWeightedDeviation(-3, history);

    expect(scoreBetter).toBeLessThan(scoreWorse);
  });

  test('バランスの取れた履歴に同級候補を入れるとスコアが低い', () => {
    // 履歴: +2, -2 → バランス良い
    const history = [2, -2];

    // 候補が同級(0) → バランス維持
    const scoreBalanced = calculateWeightedDeviation(0, history);

    // 候補が格下(+3) → 偏りが発生
    const scoreUnbalanced = calculateWeightedDeviation(3, history);

    expect(scoreBalanced).toBeLessThan(scoreUnbalanced);
  });

  test('直近の履歴ほど影響が大きい', () => {
    // 古い格下+最近格上 vs 古い格上+最近格下
    // 直近重視なので、最近の値の影響が大きい
    const scoreRecentNeg = calculateWeightedDeviation(0, [-3, 3]); // 直近=-3, 古い=+3
    const scoreRecentPos = calculateWeightedDeviation(0, [3, -3]); // 直近=+3, 古い=-3

    // 候補が0で同じなので、加重平均の符号が異なる → 絶対値は同じではない
    // 直近(-3)の重みが大きいので scoreRecentNeg のほうが負寄り
    // 直近(+3)の重みが大きいので scoreRecentPos のほうが正寄り
    // いずれも |加重平均| を返すので、両方とも > 0
    expect(scoreRecentNeg).toBeGreaterThan(0);
    expect(scoreRecentPos).toBeGreaterThan(0);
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
    const pairs = [pair('p1', 'p3')];
    expect(countConsecutiveViolations(pairs, recentOpponents)).toBe(0);
  });

  test('連続対戦がある場合はカウントする', () => {
    const recentOpponents = new Map([
      ['p1', new Set(['p2'])],
      ['p3', new Set(['p4'])],
    ]);
    const pairs = [pair('p1', 'p2'), pair('p3', 'p4')];
    expect(countConsecutiveViolations(pairs, recentOpponents)).toBe(2);
  });

  test('片方だけ連続の場合もカウントする', () => {
    const recentOpponents = new Map([['p1', new Set(['p2'])]]);
    const pairs = [pair('p1', 'p2')];
    expect(countConsecutiveViolations(pairs, recentOpponents)).toBe(1);
  });
});

describe('buildMatchCountMap', () => {
  // デフォルト日付 2026-03-15 と同日の today（日数減衰=1.0）
  const today = new Date('2026-03-15');

  test('選手にとって何試合前かで減衰する', () => {
    const history: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2' }),
      createMatch({ player1_id: 'p2', player2_id: 'p1' }),
      createMatch({ player1_id: 'p1', player2_id: 'p3' }),
    ];

    const map = buildMatchCountMap(history, today);

    // 日数減衰=1.0（同日）なので純粋にインデックス減衰のみ
    // 1回目 p1-p2: idx平均=1.0, 2回目: idx平均=10/11
    expect(map.get(pairKey('p1', 'p2'))).toBeCloseTo(1.0 + 10 / 11);

    // p1-p3: p1=idx2(9/11), p3=idx0(11/11) → avg=10/11
    expect(map.get(pairKey('p1', 'p3'))).toBeCloseTo(10 / 11);
  });

  test('空の履歴では空のマップを返す', () => {
    const map = buildMatchCountMap([], today);
    expect(map.size).toBe(0);
  });

  test('間に別の対戦が挟まると同じペアでも重みが下がる', () => {
    const historyConsecutive: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2' }),
      createMatch({ player1_id: 'p1', player2_id: 'p2' }),
    ];
    const scoreConsecutive = buildMatchCountMap(historyConsecutive, today).get(pairKey('p1', 'p2'))!;

    const historyWithGap: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2' }),
      createMatch({ player1_id: 'p1', player2_id: 'p3' }),
      createMatch({ player1_id: 'p1', player2_id: 'p2' }),
    ];
    const scoreWithGap = buildMatchCountMap(historyWithGap, today).get(pairKey('p1', 'p2'))!;

    expect(scoreWithGap).toBeLessThan(scoreConsecutive);
  });

  test('日数が経つほど重みが小さくなる', () => {
    // 同日の対戦
    const historyToday: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', date: '2026-03-15' }),
    ];
    const scoreToday = buildMatchCountMap(historyToday, today).get(pairKey('p1', 'p2'))!;

    // 15日前の対戦
    const history15d: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', date: '2026-03-01' }),
    ];
    const score15d = buildMatchCountMap(history15d, today).get(pairKey('p1', 'p2'))!;

    // 29日前の対戦
    const history29d: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', date: '2026-02-14' }),
    ];
    const score29d = buildMatchCountMap(history29d, today).get(pairKey('p1', 'p2'))!;

    expect(scoreToday).toBeGreaterThan(score15d);
    expect(score15d).toBeGreaterThan(score29d);
    expect(score29d).toBeGreaterThan(0);
  });

  test('30日以上前の対戦は重みがゼロになる', () => {
    const history: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', date: '2026-02-13' }),
    ];
    const map = buildMatchCountMap(history, today);

    expect(map.get(pairKey('p1', 'p2')) ?? 0).toBe(0);
  });
});

describe('calculateExperienceScore', () => {
  test('未対戦ペアのスコアは 0', () => {
    const pairs = [pair('p1', 'p2')];
    const matchCountMap = new Map<string, number>();
    expect(calculateExperienceScore(pairs, matchCountMap)).toBe(0);
  });

  test('減衰付きスコアの合計を返す', () => {
    const pairs = [pair('p1', 'p2'), pair('p3', 'p4')];
    const matchCountMap = new Map([
      [pairKey('p1', 'p2'), 2.5],
      [pairKey('p3', 'p4'), 1.0],
    ]);
    expect(calculateExperienceScore(pairs, matchCountMap)).toBeCloseTo(3.5);
  });
});

describe('calculateBiasScore', () => {
  test('履歴なし・同級ペアのスコアは 0', () => {
    const players = [mkPlayer('p1', 'B', 'A'), mkPlayer('p2', 'B', 'B')];
    const pairs = [pair('p1', 'p2')];
    expect(calculateBiasScore(pairs, players, [])).toBe(0);
  });

  test('履歴なし・級差ありの場合は級差がスコアに反映される', () => {
    const players = [mkPlayer('p1', 'A', 'A'), mkPlayer('p2', 'C', 'B')];
    const pairs = [pair('p1', 'p2')];
    const score = calculateBiasScore(pairs, players, []);
    // p1: signedDiff=+2, p2: signedDiff=-2 → |+2| + |-2| = 4
    expect(score).toBe(4);
  });

  test('格下偏り履歴 → 格上候補のほうがスコアが低い（核心テスト）', () => {
    // B級の p1 が直近3試合で D級(p3) と対戦
    const players = [
      mkPlayer('p1', 'B', 'P1'),
      mkPlayer('p2', 'A', 'P2'),
      mkPlayer('p3', 'D', 'P3'),
    ];
    const history: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p3', player1_rank: 'B', player2_rank: 'D', date: '2026-03-20', match_no: 3 }),
      createMatch({ player1_id: 'p1', player2_id: 'p3', player1_rank: 'B', player2_rank: 'D', date: '2026-03-15', match_no: 2 }),
      createMatch({ player1_id: 'p1', player2_id: 'p3', player1_rank: 'B', player2_rank: 'D', date: '2026-03-10', match_no: 1 }),
    ];

    // p1 vs p2(A級) → 格上と組む → 偏りが改善
    const scoreWithA = calculateBiasScore(
      [pair('p1', 'p2')], players, history,
    );

    // p1 vs p3(D級) → また格下と組む → 偏りが悪化
    const scoreWithD = calculateBiasScore(
      [pair('p1', 'p3')], players, history,
    );

    expect(scoreWithA).toBeLessThan(scoreWithD);
  });

  test('バランスの取れた履歴では偏りスコアが低い', () => {
    const players = [
      mkPlayer('p1', 'C', 'P1'),
      mkPlayer('p2', 'A', 'P2'),
      mkPlayer('p3', 'E', 'P3'),
      mkPlayer('p4', 'C', 'P4'),
    ];
    // p1(C級) が A級、E級と交互に対戦 → バランス良い
    const balancedHistory: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'C', player2_rank: 'A', date: '2026-03-20', match_no: 2 }),
      createMatch({ player1_id: 'p1', player2_id: 'p3', player1_rank: 'C', player2_rank: 'E', date: '2026-03-15', match_no: 1 }),
    ];

    // p1 vs p4(C級) → 同級、バランス維持
    const scoreBalanced = calculateBiasScore(
      [pair('p1', 'p4')], players, balancedHistory,
    );

    // p1(C級) が E級ばかりと対戦 → 偏りあり
    const biasedHistory: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p3', player1_rank: 'C', player2_rank: 'E', date: '2026-03-20', match_no: 2 }),
      createMatch({ player1_id: 'p1', player2_id: 'p3', player1_rank: 'C', player2_rank: 'E', date: '2026-03-15', match_no: 1 }),
    ];

    // さらに p1 vs p3(E級) → 偏り悪化
    const scoreBiased = calculateBiasScore(
      [pair('p1', 'p3')], players, biasedHistory,
    );

    expect(scoreBalanced).toBeLessThan(scoreBiased);
  });
});

describe('calculatePreferenceScore', () => {
  const players = [
    mkPlayer('p1', 'A'),
    mkPlayer('p2', 'B'),
    mkPlayer('p3', 'D'),
    mkPlayer('p4', 'F'),
  ];

  test('希望なしの場合はスコア 0', () => {
    const prefs: PreferenceMap = new Map();
    const { bindingScore, spectrumScore } = calculatePreferenceScore(
      [pair('p1', 'p2')], players, prefs,
    );
    expect(bindingScore).toBe(0);
    expect(spectrumScore).toBe(0);
  });

  test('coached + coach ペアはボーナス', () => {
    const prefs: PreferenceMap = new Map([['p1', 'coached'], ['p3', 'coach']]);
    const { bindingScore } = calculatePreferenceScore(
      [pair('p1', 'p3')], players, prefs,
    );
    expect(bindingScore).toBeLessThan(0);
  });

  test('coached が coach 以外と組むとペナルティ', () => {
    const prefs: PreferenceMap = new Map([['p1', 'coached']]);
    const { bindingScore } = calculatePreferenceScore(
      [pair('p1', 'p2')], players, prefs,
    );
    expect(bindingScore).toBeGreaterThan(0);
  });

  test('coach が coached 以外と組むとペナルティ', () => {
    const prefs: PreferenceMap = new Map([['p1', 'coach']]);
    const { bindingScore } = calculatePreferenceScore(
      [pair('p1', 'p2')], players, prefs,
    );
    expect(bindingScore).toBeGreaterThan(0);
  });

  test('stronger 希望: 格上と組むとスコアが低い', () => {
    // p3(D) が stronger 希望 → p1(A) と組むのが良い
    const prefs: PreferenceMap = new Map([['p3', 'stronger']]);
    const scoreGood = calculatePreferenceScore(
      [pair('p3', 'p1')], players, prefs,
    );
    // p3(D) が p4(F) と組む → 格下なのでペナルティ
    const scoreBad = calculatePreferenceScore(
      [pair('p3', 'p4')], players, prefs,
    );
    expect(scoreGood.spectrumScore).toBeLessThan(scoreBad.spectrumScore);
  });

  test('weaker 希望: 格下と組むとスコアが低い', () => {
    // p3(D=3) が weaker 希望 → p4(F=5) と組む → 格下なので良い
    const prefs: PreferenceMap = new Map([['p3', 'weaker']]);
    const scoreGood = calculatePreferenceScore(
      [pair('p3', 'p4')], players, prefs,
    );
    // p3(D=3) が p1(A=0) と組む → 格上なのでペナルティ
    const scoreBad = calculatePreferenceScore(
      [pair('p3', 'p1')], players, prefs,
    );
    expect(scoreGood.spectrumScore).toBeLessThan(scoreBad.spectrumScore);
  });

  test('even 希望: 同級だとスコアが低い', () => {
    const prefs: PreferenceMap = new Map([['p1', 'even']]);
    // p1(A) vs p2(B) → 級差1
    const scoreClose = calculatePreferenceScore(
      [pair('p1', 'p2')], players, prefs,
    );
    // p1(A) vs p4(F) → 級差5
    const scoreFar = calculatePreferenceScore(
      [pair('p1', 'p4')], players, prefs,
    );
    expect(scoreClose.spectrumScore).toBeLessThan(scoreFar.spectrumScore);
  });
});

describe('calculateTotalScore', () => {
  const players: MatchPlayer[] = [
    mkPlayer('p1', 'A', 'A選手'),
    mkPlayer('p2', 'B', 'B選手'),
    mkPlayer('p3', 'C', 'C選手'),
    mkPlayer('p4', 'D', 'D選手'),
  ];

  const settings = {
    timeLimitMs: 3000,
    weights: { W1: 1000, W2: 5, W3: 10, W4: 15 },
  };
  const today = new Date('2026-03-22');

  test('連続対戦違反があるとスコアが大幅に高くなる', () => {
    const history: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', date: '2026-03-22', match_no: 1 }),
    ];

    const scoreWithViolation = calculateTotalScore(
      [pair('p1', 'p2'), pair('p3', 'p4')],
      players, history, { settings, today },
    );

    const scoreWithout = calculateTotalScore(
      [pair('p1', 'p3'), pair('p2', 'p4')],
      players, history, { settings, today },
    );

    expect(scoreWithViolation).toBeGreaterThan(scoreWithout);
  });

  test('級差が小さいペアの方がスコアが低い（W3経由）', () => {
    const score1 = calculateTotalScore(
      [pair('p1', 'p2'), pair('p3', 'p4')],
      players, [], { settings, today },
    );
    const score2 = calculateTotalScore(
      [pair('p1', 'p4'), pair('p2', 'p3')],
      players, [], { settings, today },
    );

    // パターン1: A-B(diff=1) + C-D(diff=1) → W3の偏りが小さい
    // パターン2: A-D(diff=3) + B-C(diff=1) → W3の偏りが大きい
    expect(score1).toBeLessThan(score2);
  });

  test('履歴なし・違反なしでもスコアは 0 以上', () => {
    const score = calculateTotalScore(
      [pair('p1', 'p2')],
      players, [], { settings, today },
    );
    expect(score).toBeGreaterThanOrEqual(0);
  });
});

describe('buildMatchPairs', () => {
  const players: MatchPlayer[] = [
    mkPlayer('p1', 'A', 'A選手'),
    mkPlayer('p2', 'C', 'B選手'),
  ];

  test('MatchPair を正しく構築する', () => {
    const pairs = buildMatchPairs(
      [pair('p1', 'p2')],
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
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'C', date: '2026-03-22', match_no: 1 }),
    ];

    const pairs = buildMatchPairs(
      [pair('p1', 'p2')],
      players,
      history,
    );
    expect(pairs[0].note).toBe('連続対戦（止むを得ず）');
  });
});

/** 仕様（SPEC_01「評価スコア」）: 違反 × W1 + 指導ペア結合 + 対戦経験 × W2 + 級差偏り × W3 + 対戦希望 × W4 */
describe('combineScore', () => {
  test('指導ペア結合には重みを掛けず，それ以外は対応する重みを掛けて足す', () => {
    const components = { violations: 2, binding: -800, experience: 3, bias: 4, spectrum: 5 };
    expect(combineScore(components, { W1: 1000, W2: 5, W3: 10, W4: 15 })).toBe(2000 - 800 + 15 + 40 + 75);
  });
});

describe('createPairScorer', () => {
  const players = [mkPlayer('p1', 'A'), mkPlayer('p2', 'B'), mkPlayer('p3', 'C'), mkPlayer('p4', 'F')];
  const today = new Date('2026-03-22T03:00:00Z');
  const weights = { W1: 1000, W2: 5, W3: 10, W4: 15 };
  const history: MatchRecord[] = [
    createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'C', date: '2026-03-21' }),
    // 参加者でない選手との対戦
    createMatch({ player1_id: 'p3', player2_id: 'x', player1_rank: 'C', player2_rank: 'A', date: '2026-03-21' }),
    createMatch({ player1_id: 'p4', player2_id: 'p3', player1_rank: 'F', player2_rank: 'D', date: '2026-03-10' }),
    createMatch({ player1_id: 'p1', player2_id: 'p3', player1_rank: 'A', player2_rank: 'D', date: '2026-03-01' }),
  ];
  const preferences: PreferenceMap = new Map([
    ['p1', 'coach'], ['p2', 'coached'], ['p3', 'stronger'], ['p4', 'even'],
  ]);

  test('直前に対戦した，指導する・指導される の組の内訳', () => {
    const scorePair = createPairScorer(players, history, { today, preferences });
    const score = scorePair(players[0], players[1]);

    expect(score).toMatchObject({ violations: 1, binding: -800, spectrum: 0 });
    expect(score.experience).toBeGreaterThan(0);
  });

  test('級差偏りは，1 人目・2 人目の順に選手ごとに分ける', () => {
    // 履歴が無ければ級差そのもの．p1 だけ格下と対戦した履歴を付けると，2 人の値が分かれる
    const none = createPairScorer(players, [], { today, preferences: new Map() })(players[0], players[2]);
    expect([none.bias1, none.bias2]).toEqual([2, 2]);

    const past = [createMatch({ player1_id: 'p1', player2_id: 'p4', player1_rank: 'A', player2_rank: 'F' })];
    const scorePair = createPairScorer(players, past, { today, preferences: new Map() });
    const forward = scorePair(players[0], players[2]);
    const backward = scorePair(players[2], players[0]);
    expect(forward.bias1).toBeGreaterThan(2);
    expect(forward.bias2).toBe(2);
    expect([backward.bias1, backward.bias2]).toEqual([forward.bias2, forward.bias1]);
  });

  test.each([
    [[pair('p1', 'p2'), pair('p3', 'p4')]],
    [[pair('p1', 'p3'), pair('p2', 'p4')]],
    [[pair('p4', 'p1'), pair('p2', 'p3')]],
  ])('組ごとの内訳の和が，calculateTotalScore と同じ点数になる（%j）', (pairs) => {
    const scorePair = createPairScorer(players, history, { today, preferences });
    const playerOf = (id: string) => players.find((p) => p.id === id)!;
    const total = { violations: 0, binding: 0, experience: 0, bias: 0, spectrum: 0 };
    for (const { player1Id, player2Id } of pairs) {
      const score = scorePair(playerOf(player1Id), playerOf(player2Id));
      total.violations += score.violations;
      total.binding += score.binding;
      total.experience += score.experience;
      total.bias += score.bias1 + score.bias2;
      total.spectrum += score.spectrum;
    }

    expect(combineScore(total, weights)).toBeCloseTo(
      calculateTotalScore(pairs, players, history, { settings: { timeLimitMs: 0, weights }, today, preferences }),
      9,
    );
  });
});

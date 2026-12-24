// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';

import { DEFAULT_WEIGHTS } from '@/constants/match';
import { createSeededRandom } from '@/test-utils/seeded-random';

import { searchExhaustively, searchLocally } from './pairing-search';
import type { IndexPair, PairingProblem } from './pairing-search';

/**
 * 仕様（SPEC_01「探索方式」）:
 * - 全探索はスコア最小の解を返す．局所探索は 2 組の間の入れ替えと混ぜ直しで良い解を探す（最小の保証は無い）
 * - 制限時間を過ぎたら，その時点で最良の解を返す
 */

/** 組ごとの点数を costOf で決めた問題を作る（W2 = 1 の対戦経験スコアだけを使うので，点数 = 組の点数の和） */
function problemOf(
  playerCount: number,
  costOf: (i: number, j: number) => number,
  overrides: Partial<PairingProblem> = {},
): PairingProblem {
  const scoreOf = (experience: number) => ({
    violations: 0, binding: 0, experience, bias1: 0, bias2: 0, spectrum: 0,
  });
  const pairScores: PairingProblem['pairScores'] = new Array(playerCount ** 2);
  for (let i = 0; i < playerCount; i++) {
    for (let j = i + 1; j < playerCount; j++) pairScores[i * playerCount + j] = scoreOf(costOf(i, j));
  }
  return {
    playerCount,
    pairScores,
    fixedScores: [],
    weights: { ...DEFAULT_WEIGHTS, W2: 1 },
    excludedPairs: [],
    deadline: Infinity,
    ...overrides,
  };
}

/** 組の点数が 0〜99 の整数で決まる問題（整数なので和に誤差が出ない） */
function randomProblem(playerCount: number, seed: number, overrides: Partial<PairingProblem> = {}) {
  const random = createSeededRandom(seed);
  return problemOf(playerCount, () => Math.floor(random() * 100), overrides);
}

const costOfPairs = (problem: PairingProblem, pairs: IndexPair[]) =>
  pairs.reduce((sum, [i, j]) => sum + problem.pairScores[i * problem.playerCount + j].experience, 0);

/** 全員が 1 回ずつ入っている */
function expectComplete(pairs: IndexPair[], playerCount: number) {
  expect(pairs.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: playerCount }, (_, i) => i));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('searchExhaustively', () => {
  test('点数の和が最小の案を返す', () => {
    const problem = problemOf(4, (i, j) => (i + j === 3 ? 1 : 10));
    // (0,3) と (1,2) は i + j = 3 で 1 点ずつ．他の案は 20 点
    expect(searchExhaustively(problem)).toEqual({ pairs: [[0, 3], [1, 2]], score: 2 });
  });

  test('同点なら先の（参加者の順で組んだ）案を返す', () => {
    expect(searchExhaustively(problemOf(6, () => 1))?.pairs).toEqual([[0, 1], [2, 3], [4, 5]]);
  });

  test('固定ペアの点数を含めた合計を返す', () => {
    const fixed = { violations: 1, binding: 0, experience: 2, bias1: 0, bias2: 0, spectrum: 0 };
    expect(searchExhaustively(problemOf(4, () => 1, { fixedScores: [fixed] }))?.score).toBe(1004);
  });

  test('避ける組をすべて含む案だけを外す（一部だけ同じ案は外さない）', () => {
    const cost = (i: number, j: number) => (i === 0 && j === 1 ? 0 : i + j);
    const excludedPairs: IndexPair[] = [[2, 3], [0, 1], [4, 5]];
    const result = searchExhaustively(problemOf(6, cost, { excludedPairs }));

    // (0,1) が安いので，避けた後も (0,1) を含む案が最小
    expect(result?.pairs[0]).toEqual([0, 1]);
    expect(result?.pairs).not.toEqual([[0, 1], [2, 3], [4, 5]]);
  });

  test('避ける案しか無ければ null', () => {
    expect(searchExhaustively(problemOf(2, () => 1, { excludedPairs: [[0, 1]] }))).toBeNull();
  });

  test('制限時間を過ぎていても 1 案は返す．最初の案が避ける案なら次の案まで調べる', () => {
    const first: IndexPair[] = [[0, 1], [2, 3]];
    expect(searchExhaustively(problemOf(4, () => 1, { deadline: -Infinity }))?.pairs).toEqual(first);
    expect(
      searchExhaustively(problemOf(4, () => 1, { deadline: -Infinity, excludedPairs: first }))?.pairs,
    ).toEqual([[0, 2], [1, 3]]);
  });

  test('途中で制限時間を過ぎたら，そこまでで最良の案を返す', () => {
    // 案の順は (01,23)=20，(02,13)=2，(03,12)=0．2 案目の後で時間切れにする
    const costs: Record<string, number> = { '0,1': 10, '2,3': 10, '0,2': 1, '1,3': 1, '0,3': 0, '1,2': 0 };
    vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(100);
    const problem = problemOf(4, (i, j) => costs[`${i},${j}`], { deadline: 50 });

    expect(searchExhaustively(problem)).toEqual({ pairs: [[0, 2], [1, 3]], score: 2 });
  });
});

describe('searchLocally', () => {
  test.each([1, 2, 3, 4, 5])('小さい構成では全探索と同じ最小の点数になる（乱数の種 %i）', (seed) => {
    const problem = randomProblem(10, seed);
    const result = searchLocally(problem, createSeededRandom(seed));

    expectComplete(result.pairs, 10);
    expect(result.score).toBe(searchExhaustively(problem)!.score);
    expect(result.score).toBe(costOfPairs(problem, result.pairs));
  });

  test('16 人で，最適と分かっている唯一の案を見つける', () => {
    // i と 15 - i の組だけ 0 点，他は 1 点以上
    const problem = problemOf(16, (i, j) => (i + j === 15 ? 0 : 1 + Math.abs(i + j - 15)));
    const result = searchLocally(problem, createSeededRandom(1));

    expect(result.score).toBe(0);
    // 組は参加者の順に並ぶ
    expect(result.pairs).toEqual(Array.from({ length: 8 }, (_, i) => [i, 15 - i]));
  });

  test.each([1, 2, 3])('最小の案を避けると，全探索で避けたときと同じ点数になる（乱数の種 %i）', (seed) => {
    const problem = randomProblem(10, seed);
    const excludedPairs = searchExhaustively(problem)!.pairs;
    const excluding = { ...problem, excludedPairs };
    const result = searchLocally(excluding, createSeededRandom(seed));

    expectComplete(result.pairs, 10);
    expect(result.pairs).not.toEqual(excludedPairs);
    expect(result.score).toBe(searchExhaustively(excluding)!.score);
  });

  test.each([0, 0.5, 0.999999])('最初の案が避ける案でも，時間切れのときに避ける案を返さない（乱数が常に %d）', (value) => {
    const problem = problemOf(16, () => 1, { deadline: -Infinity });
    const first = searchLocally(problem, () => value);
    const result = searchLocally({ ...problem, excludedPairs: first.pairs }, () => value);

    expectComplete(result.pairs, 16);
    expect(result.pairs).not.toEqual(first.pairs);
  });

  test.each([0, 0.999999])('乱数が偏っていても，時間切れに頼らず終わる（常に %d）', (value) => {
    const result = searchLocally(randomProblem(16, 1), () => value);
    expectComplete(result.pairs, 16);
  });

  test('固定ペアの点数を含めた合計を返す', () => {
    const fixed = { violations: 1, binding: 0, experience: 2, bias1: 0, bias2: 0, spectrum: 0 };
    const result = searchLocally(problemOf(16, () => 1, { fixedScores: [fixed] }), createSeededRandom(1));
    expect(result.score).toBe(1010);
  });

  test('制限時間を過ぎたら，すぐに打ち切って案を返す', () => {
    let now = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now++);
    const random = vi.fn(createSeededRandom(1));
    const result = searchLocally(randomProblem(100, 1, { deadline: 20 }), random);

    expectComplete(result.pairs, 100);
    // 期限（20 回目の確認）を過ぎた後は，数回の確認で終わる
    expect(clock.mock.calls.length).toBeLessThan(30);
    // 時計を見ないまま混ぜ直しを続けていない（1 回の混ぜ直しで使う乱数は 10 個足らず）
    expect(random.mock.calls.length).toBeLessThan(1000);
  });
});

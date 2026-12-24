import {
  LOCAL_SEARCH_MAX_STALE_RESTARTS,
  LOCAL_SEARCH_SHUFFLE_PAIRS,
  LOCAL_SEARCH_STALL_PER_PAIR,
} from '@/constants/match';

import { combineScore } from './scoring';
import type { PairScore, ScoreComponents } from './scoring';
import type { SearchSettings } from './types';

/** 選手の添字（0 始まり）で表した組．必ず [小さい添字, 大きい添字] */
export type IndexPair = [number, number];

/** 自動で組む選手の探索に必要な情報（選手は添字で表す） */
export type PairingProblem = {
  /** 自動で組む選手の人数（2 以上の偶数） */
  playerCount: number;
  /** 組（i, j）の点数．i * playerCount + j の位置に入れる（i < j だけ） */
  pairScores: PairScore[];
  /** 固定ペアの点数（先に足しておく） */
  fixedScores: PairScore[];
  weights: SearchSettings['weights'];
  /** 避ける組の一覧．すべてを含む案を候補から外す．避けるものが無ければ空 */
  excludedPairs: IndexPair[];
  /** 打ち切る時刻（Date.now() の値） */
  deadline: number;
};

/** 探索の結果 */
export type PairingResult = { pairs: IndexPair[]; score: number };

// 浮動小数点の誤差だけの差を改善とみなすと，同点の案の間を行き来して終わらなくなる
const SCORE_EPSILON = 1e-9;

const ZERO_SCORE: ScoreComponents = { violations: 0, binding: 0, experience: 0, bias: 0, spectrum: 0 };

function addPairScore(total: ScoreComponents, pair: PairScore): ScoreComponents {
  return {
    violations: total.violations + pair.violations,
    binding: total.binding + pair.binding,
    experience: total.experience + pair.experience,
    // calculateBiasScore と同じ順に 1 人ずつ足す（まとめて足すと丸め誤差で同点の判定が変わる）
    bias: total.bias + pair.bias1 + pair.bias2,
    spectrum: total.spectrum + pair.spectrum,
  };
}

function sumFixedScores(problem: PairingProblem): ScoreComponents {
  return problem.fixedScores.reduce(addPairScore, ZERO_SCORE);
}

/** 避ける組を，両方の向きから引ける表にする */
function buildExcludedTable({ playerCount, excludedPairs }: PairingProblem): Uint8Array {
  const table = new Uint8Array(playerCount * playerCount);
  for (const [i, j] of excludedPairs) {
    table[i * playerCount + j] = 1;
    table[j * playerCount + i] = 1;
  }
  return table;
}

/**
 * 全部の組み合わせを辞書順に 1 つずつ作りながら調べ，点数が最小の案を返す（同点なら先に見つけた案）
 * 途中までの点数を持ち回るので，案ごとの採点はしない．制限時間を超えても，必ず 1 案は調べる
 * @returns 避ける組しか無かったときは null
 */
export function searchExhaustively(problem: PairingProblem): PairingResult | null {
  const { playerCount, pairScores, weights, excludedPairs, deadline } = problem;
  const excludedTable = buildExcludedTable(problem);
  const used = new Array<boolean>(playerCount).fill(false);
  const current: IndexPair[] = [];
  let best: PairingResult | null = null;

  /** @returns 制限時間を超えて打ち切るとき false */
  function visit(from: number, total: ScoreComponents, excludedCount: number): boolean {
    let first = from;
    while (first < playerCount && used[first]) first++;

    if (first === playerCount) {
      const isExcluded = excludedPairs.length > 0 && excludedCount === excludedPairs.length;
      if (!isExcluded) {
        const score = combineScore(total, weights);
        if (best === null || score < best.score) best = { pairs: [...current], score };
      }
      return best === null || Date.now() <= deadline;
    }

    used[first] = true;
    for (let partner = first + 1; partner < playerCount; partner++) {
      if (used[partner]) continue;
      const index = first * playerCount + partner;
      used[partner] = true;
      current.push([first, partner]);
      const shouldContinue = visit(
        first + 1,
        addPairScore(total, pairScores[index]),
        excludedCount + excludedTable[index],
      );
      current.pop();
      used[partner] = false;
      if (!shouldContinue) return false;
    }
    used[first] = false;
    return true;
  }

  visit(0, sumFixedScores(problem), 0);
  return best;
}

/**
 * 局所探索で点数の小さい案を探す（人数が多く，全部は調べられないとき用）
 *
 * 点数は組ごとの点数の和なので，2 組の相手を入れ替えたときの差は，その 2 組だけで計算できる．
 * 1. ばらばらに組んだ案から，2 組の間の入れ替えを，良くならなくなるまで繰り返す
 * 2. 無作為に選んだ数組を混ぜて 1 をやり直し，悪くならなければ採用する
 * 3. しばらく良くならなければ，新しい案から始める．それでも良くならなければ終える
 *
 * 制限時間を超えても，必ず 1 案は返す
 * @param random - 0 以上 1 未満の乱数を返す関数
 */
export function searchLocally(problem: PairingProblem, random: () => number): PairingResult {
  const { playerCount, pairScores, weights, excludedPairs, deadline } = problem;
  const pairCount = playerCount / 2;
  const excludedTable = buildExcludedTable(problem);

  const costs = new Float64Array(playerCount * playerCount);
  for (let i = 0; i < playerCount; i++) {
    for (let j = i + 1; j < playerCount; j++) {
      const cost = combineScore(addPairScore(ZERO_SCORE, pairScores[i * playerCount + j]), weights);
      costs[i * playerCount + j] = cost;
      costs[j * playerCount + i] = cost;
    }
  }

  // 今の案．k 組目は members[2k] と members[2k + 1]
  const members = new Int32Array(playerCount);
  const pairOrder = Int32Array.from({ length: pairCount }, (_, k) => k);

  const at = (table: Float64Array | Uint8Array, a: number, b: number) => table[a * playerCount + b];

  const sumCurrent = (table: Float64Array | Uint8Array) => {
    let sum = 0;
    for (let k = 0; k < playerCount; k += 2) sum += at(table, members[k], members[k + 1]);
    return sum;
  };

  const isExcluded = () =>
    excludedPairs.length > 0 && sumCurrent(excludedTable) === excludedPairs.length;

  const randomInt = (max: number) => Math.floor(random() * max);

  /** 最も良くなる 2 組の間の入れ替えを，pending の組について繰り返す（避ける案になる入れ替えはしない） */
  function improve(pending: number[]) {
    let excludedCount = sumCurrent(excludedTable);

    while (pending.length > 0) {
      const k = pending.pop()!;
      const a = members[2 * k];
      const b = members[2 * k + 1];
      let bestDelta = -SCORE_EPSILON;
      let bestPair = -1;
      let bestSide = 0;
      let bestExcludedCount = 0;

      for (let l = 0; l < pairCount; l++) {
        if (l === k) continue;
        const before = at(costs, a, b) + at(costs, members[2 * l], members[2 * l + 1]);
        // b を，相手の組の 1 人目・2 人目のどちらと入れ替えるか
        for (let side = 0; side < 2; side++) {
          const c = members[2 * l + side];
          const d = members[2 * l + 1 - side];
          const delta = at(costs, a, c) + at(costs, b, d) - before;
          if (!(delta < bestDelta)) continue;

          const nextExcludedCount =
            excludedCount -
            at(excludedTable, a, b) -
            at(excludedTable, c, d) +
            at(excludedTable, a, c) +
            at(excludedTable, b, d);
          if (excludedPairs.length > 0 && nextExcludedCount === excludedPairs.length) continue;

          bestDelta = delta;
          bestPair = l;
          bestSide = side;
          bestExcludedCount = nextExcludedCount;
        }
      }

      if (bestPair < 0) continue;
      members[2 * k + 1] = members[2 * bestPair + bestSide];
      members[2 * bestPair + bestSide] = b;
      excludedCount = bestExcludedCount;
      pending.push(bestPair, k);
    }
  }

  function startFromRandom() {
    for (let i = 0; i < playerCount; i++) members[i] = i;
    for (let i = playerCount - 1; i > 0; i--) swapMembers(i, randomInt(i + 1));
    // 避ける案に当たったら，2 組の間で 1 人入れ替えて別の案にする
    if (isExcluded()) swapMembers(1, 2);
    improve(Array.from({ length: pairCount }, (_, k) => k));
  }

  function swapMembers(i: number, j: number) {
    const moved = members[i];
    members[i] = members[j];
    members[j] = moved;
  }

  /** 無作為に選んだ数組の選手を混ぜる */
  function shufflePairs(): number[] {
    const count = Math.min(LOCAL_SEARCH_SHUFFLE_PAIRS, pairCount);
    for (let i = 0; i < count; i++) {
      const j = i + randomInt(pairCount - i);
      const picked = pairOrder[j];
      pairOrder[j] = pairOrder[i];
      pairOrder[i] = picked;
    }
    const slot = (i: number) => 2 * pairOrder[i >> 1] + (i & 1);
    for (let i = count * 2 - 1; i > 0; i--) swapMembers(slot(i), slot(randomInt(i + 1)));
    return Array.from(pairOrder.subarray(0, count));
  }

  const isTimeUp = () => Date.now() > deadline;
  const stallLimit = pairCount * LOCAL_SEARCH_STALL_PER_PAIR;
  const previous = new Int32Array(playerCount);

  startFromRandom();
  const best = members.slice();
  let bestCost = sumCurrent(costs);
  let staleRestarts = 0;

  while (staleRestarts < LOCAL_SEARCH_MAX_STALE_RESTARTS && !isTimeUp()) {
    let currentCost = sumCurrent(costs);
    let stall = 0;

    while (stall < stallLimit && !isTimeUp()) {
      previous.set(members);
      const shuffled = shufflePairs();
      if (isExcluded()) {
        members.set(previous);
        stall++;
        continue;
      }
      improve(shuffled);

      const cost = sumCurrent(costs);
      if (cost > currentCost + SCORE_EPSILON) {
        members.set(previous);
        stall++;
        continue;
      }
      // 同点の案にも移る（同じ案に留まるより，その先の良い案に届きやすい）
      stall = cost < currentCost - SCORE_EPSILON ? 0 : stall + 1;
      currentCost = cost;
    }

    if (currentCost < bestCost - SCORE_EPSILON) {
      best.set(members);
      bestCost = currentCost;
      staleRestarts = 0;
    } else {
      staleRestarts++;
    }
    startFromRandom();
  }

  const pairs: IndexPair[] = [];
  for (let k = 0; k < playerCount; k += 2) {
    pairs.push([Math.min(best[k], best[k + 1]), Math.max(best[k], best[k + 1])]);
  }
  // 全部を調べるときと同じ並び（参加者の順）で返す
  pairs.sort((p, q) => p[0] - q[0]);

  const total = pairs.reduce(
    (sum, [i, j]) => addPairScore(sum, pairScores[i * playerCount + j]),
    sumFixedScores(problem),
  );
  return { pairs, score: combineScore(total, weights) };
}

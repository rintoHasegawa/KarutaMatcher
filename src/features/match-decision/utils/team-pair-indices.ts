/**
 * 対戦ペアの一覧から，個人戦・団体戦ごとにペアの添字を取り出す（純粋関数）
 */

import { isIndividualPair } from '@/utils/team-match';

import type { MatchPair } from './types';

/** 条件に合うペアの添字を，一覧の順に返す */
function pairIndicesWhere(pairs: MatchPair[], matches: (pair: MatchPair) => boolean): number[] {
  return pairs.flatMap((pair, i) => (matches(pair) ? [i] : []));
}

/**
 * 個人戦のペアの添字を返す
 * @param pairs - 対戦ペアの一覧
 * @param teamGroupIds - 今表示している団体戦の ID（ここに無い団体戦のペアは個人戦として扱う）
 */
export function individualPairIndices(pairs: MatchPair[], teamGroupIds: ReadonlySet<string>): number[] {
  return pairIndicesWhere(pairs, (pair) => isIndividualPair(pair.teamGroupId, teamGroupIds));
}

/** 指定した団体戦に入っているペアの添字を返す */
export function teamGroupPairIndices(pairs: MatchPair[], teamGroupId: string): number[] {
  return pairIndicesWhere(pairs, (pair) => pair.teamGroupId === teamGroupId);
}

/**
 * 団体戦のまとめ・ペアの追加・外す・解除・ペアの左右入れ替えに関する状態更新（純粋関数）
 */

import type { MatchPair, TeamGroup } from '../../utils/types';

import type { MatchDecisionState } from '../use-match-decision';

/**
 * ペアが 1 組以上残っている団体戦だけを返す。
 * 「対戦を決める」のやり直しやペアの解除で団体戦のペアが無くなることがあるため，表示・保存の前に使う
 */
export function activeTeamGroups(groups: TeamGroup[], pairs: MatchPair[]): TeamGroup[] {
  const used = new Set(pairs.map((p) => p.teamGroupId).filter((id): id is string => id !== undefined));
  return groups.filter((g) => used.has(g.id));
}

/**
 * 選んだペアを 1 つの団体戦にまとめる（既に別の団体戦に入っているペアは移し替える）
 * @param pairIndices - まとめるペアの添字
 * @param group - 作る団体戦（id はユニークであること）
 */
export function handleCreateTeamGroup(
  prev: MatchDecisionState,
  pairIndices: number[],
  group: TeamGroup,
): Partial<MatchDecisionState> | null {
  const indices = new Set(pairIndices.filter((i) => i >= 0 && i < prev.decidedPairs.length));
  if (indices.size === 0) return null;
  const decidedPairs = prev.decidedPairs.map((pair, i) =>
    indices.has(i) ? { ...pair, teamGroupId: group.id } : pair,
  );
  return {
    decidedPairs,
    teamGroups: activeTeamGroups([...(prev.teamGroups ?? []), group], decidedPairs),
  };
}

/** 団体戦を解除する（ペアは個人戦として残す） */
export function handleDissolveTeamGroup(
  prev: MatchDecisionState,
  groupId: string,
): Partial<MatchDecisionState> {
  return {
    decidedPairs: prev.decidedPairs.map((pair) => {
      if (pair.teamGroupId !== groupId) return pair;
      const rest = { ...pair };
      delete rest.teamGroupId;
      return rest;
    }),
    teamGroups: (prev.teamGroups ?? []).filter((g) => g.id !== groupId),
  };
}

/** ペアの左右（player1 / player2）を入れ替える（団体戦でどちらのチームの選手かを直すため） */
export function handleSwapPairSides(
  prev: MatchDecisionState,
  pairIndex: number,
): Partial<MatchDecisionState> | null {
  const pair = prev.decidedPairs[pairIndex];
  if (!pair) return null;
  const decidedPairs = [...prev.decidedPairs];
  decidedPairs[pairIndex] = { ...pair, player1: pair.player2, player2: pair.player1 };
  return { decidedPairs };
}

/**
 * 作成済みの団体戦にペアを加える（既に別の団体戦に入っているペアは移し替える）
 * @param groupId - 加える先の団体戦（ペアが 1 組以上ある団体戦であること）
 * @param pairIndices - 加えるペアの添字
 */
export function handleAddPairsToTeamGroup(
  prev: MatchDecisionState,
  groupId: string,
  pairIndices: number[],
): Partial<MatchDecisionState> | null {
  if (!activeTeamGroups(prev.teamGroups ?? [], prev.decidedPairs).some((g) => g.id === groupId)) return null;
  const indices = new Set(pairIndices.filter((i) => i >= 0 && i < prev.decidedPairs.length));
  if (indices.size === 0) return null;
  const decidedPairs = prev.decidedPairs.map((pair, i) =>
    indices.has(i) ? { ...pair, teamGroupId: groupId } : pair,
  );
  return {
    decidedPairs,
    teamGroups: activeTeamGroups(prev.teamGroups ?? [], decidedPairs),
  };
}

/** ペアを団体戦から外して個人戦に戻す（最後の 1 組を外した団体戦は無くなる） */
export function handleRemovePairFromTeamGroup(
  prev: MatchDecisionState,
  pairIndex: number,
): Partial<MatchDecisionState> | null {
  const pair = prev.decidedPairs[pairIndex];
  if (!pair || pair.teamGroupId === undefined) return null;
  const rest = { ...pair };
  delete rest.teamGroupId;
  const decidedPairs = [...prev.decidedPairs];
  decidedPairs[pairIndex] = rest;
  return {
    decidedPairs,
    teamGroups: activeTeamGroups(prev.teamGroups ?? [], decidedPairs),
  };
}

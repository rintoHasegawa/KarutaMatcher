// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { REFERENCE_PERIOD_TYPES } from '@/constants/match';

import type { MatchPair, MatchPlayer, TeamGroup } from '../../utils/types';
import type { MatchDecisionState } from '../use-match-decision';
import { createPair } from '../match-decision-reducers';

import {
  activeTeamGroups,
  handleAddPairsToTeamGroup,
  handleCreateTeamGroup,
  handleDissolveTeamGroup,
  handleRemovePairFromTeamGroup,
  handleSwapPairSides,
} from './team-reducers';

function player(id: string): MatchPlayer {
  return { id, name: id, rank: 'C', grade_option_id: null, name_kana: '', is_active: true };
}

const [a, b, c, d, e, f] = ['a', 'b', 'c', 'd', 'e', 'f'].map(player);
const G1: TeamGroup = { id: 'g1', team1Name: '東京', team2Name: '大阪' };
const G2: TeamGroup = { id: 'g2', team1Name: '京都', team2Name: '奈良' };

function pair(p1: MatchPlayer, p2: MatchPlayer, teamGroupId?: string): MatchPair {
  const base = createPair(p1, p2);
  return teamGroupId === undefined ? base : { ...base, teamGroupId };
}

function makeState(decidedPairs: MatchPair[], teamGroups: TeamGroup[] = []): MatchDecisionState {
  return {
    allPlayers: [a, b, c, d, e, f],
    selectedIds: new Set(['a', 'b', 'c', 'd', 'e', 'f']),
    decidedPairs,
    lockedIndices: new Set<number>(),
    selection: null,
    restPlayer: null,
    restLocked: false,
    referencePeriod: { type: REFERENCE_PERIOD_TYPES.ALL },
    searchTimeLimit: 3000,
    preferences: new Map(),
    saving: false,
    error: null,
    previousPairing: null,
    teamGroups,
  };
}

describe('activeTeamGroups', () => {
  test('ペアが 1 組以上ある団体戦だけを返す', () => {
    expect(activeTeamGroups([G1, G2], [pair(a, b, 'g2'), pair(c, d)])).toEqual([G2]);
  });
});

describe('handleCreateTeamGroup', () => {
  test('選んだペアを 1 組から団体戦にまとめられる', () => {
    const result = handleCreateTeamGroup(makeState([pair(a, b), pair(c, d)]), [1], G1);
    expect(result?.decidedPairs?.[0].teamGroupId).toBeUndefined();
    expect(result?.decidedPairs?.[1].teamGroupId).toBe('g1');
    expect(result?.teamGroups).toEqual([G1]);
  });

  test('有効な添字が無ければ null', () => {
    expect(handleCreateTeamGroup(makeState([pair(a, b)]), [5, -1], G1)).toBeNull();
  });

  test('別の団体戦のペアは移し替え，空になった団体戦は消える', () => {
    const result = handleCreateTeamGroup(makeState([pair(a, b, 'g2')], [G2]), [0], G1);
    expect(result?.decidedPairs?.[0].teamGroupId).toBe('g1');
    expect(result?.teamGroups).toEqual([G1]);
  });
});

describe('handleDissolveTeamGroup', () => {
  test('団体戦を解除してもペアは個人戦として残る', () => {
    const result = handleDissolveTeamGroup(makeState([pair(a, b, 'g1'), pair(c, d, 'g2')], [G1, G2]), 'g1');
    expect(result.decidedPairs).toHaveLength(2);
    expect(result.decidedPairs?.[0].teamGroupId).toBeUndefined();
    expect(result.decidedPairs?.[1].teamGroupId).toBe('g2');
    expect(result.teamGroups).toEqual([G2]);
  });
});

describe('handleSwapPairSides', () => {
  test('ペアの左右を入れ替える（団体戦の所属は保つ）', () => {
    const result = handleSwapPairSides(makeState([pair(a, b, 'g1')], [G1]), 0);
    expect(result?.decidedPairs?.[0].player1.id).toBe('b');
    expect(result?.decidedPairs?.[0].player2.id).toBe('a');
    expect(result?.decidedPairs?.[0].teamGroupId).toBe('g1');
  });

  test('範囲外なら null', () => {
    expect(handleSwapPairSides(makeState([pair(a, b)]), 3)).toBeNull();
  });
});

describe('handleAddPairsToTeamGroup', () => {
  test('個人戦のペアを途中から団体戦に加えられる', () => {
    const result = handleAddPairsToTeamGroup(makeState([pair(a, b, 'g1'), pair(c, d)], [G1]), 'g1', [1]);
    expect(result?.decidedPairs?.map((p) => p.teamGroupId)).toEqual(['g1', 'g1']);
    expect(result?.teamGroups).toEqual([G1]);
  });

  test('他の団体戦のペアは移し替え，空になった元の団体戦は消える', () => {
    const state = makeState([pair(a, b, 'g1'), pair(c, d, 'g2')], [G1, G2]);
    const result = handleAddPairsToTeamGroup(state, 'g1', [1]);
    expect(result?.decidedPairs?.[1].teamGroupId).toBe('g1');
    expect(result?.teamGroups).toEqual([G1]);
  });

  test('他の団体戦のペアを移しても元の団体戦にペアが残れば団体戦も残る', () => {
    const state = makeState([pair(a, b, 'g1'), pair(c, d, 'g2'), pair(e, f, 'g2')], [G1, G2]);
    const result = handleAddPairsToTeamGroup(state, 'g1', [1]);
    expect(result?.teamGroups).toEqual([G1, G2]);
  });

  test('存在しない団体戦なら null', () => {
    expect(handleAddPairsToTeamGroup(makeState([pair(a, b)], [G1]), 'none', [0])).toBeNull();
  });

  test('ペアが 1 組も無い団体戦（一覧にだけ残っている）なら null', () => {
    expect(handleAddPairsToTeamGroup(makeState([pair(a, b)], [G1]), 'g1', [0])).toBeNull();
  });

  test('有効な添字が無ければ null', () => {
    expect(handleAddPairsToTeamGroup(makeState([pair(a, b, 'g1')], [G1]), 'g1', [9, -1])).toBeNull();
  });
});

describe('handleRemovePairFromTeamGroup', () => {
  test('1 組だけ外して個人戦に戻す（残りがあれば団体戦は残る）', () => {
    const result = handleRemovePairFromTeamGroup(makeState([pair(a, b, 'g1'), pair(c, d, 'g1')], [G1]), 0);
    expect(result?.decidedPairs?.[0].teamGroupId).toBeUndefined();
    expect(result?.decidedPairs?.[0]).not.toHaveProperty('teamGroupId');
    expect(result?.decidedPairs?.[1].teamGroupId).toBe('g1');
    expect(result?.teamGroups).toEqual([G1]);
  });

  test('最後の 1 組を外すと団体戦も消える', () => {
    const result = handleRemovePairFromTeamGroup(makeState([pair(a, b, 'g1'), pair(c, d)], [G1]), 0);
    expect(result?.decidedPairs).toHaveLength(2);
    expect(result?.teamGroups).toEqual([]);
  });

  test('団体戦に入っていないペアなら null', () => {
    expect(handleRemovePairFromTeamGroup(makeState([pair(a, b)]), 0)).toBeNull();
  });

  test('範囲外なら null', () => {
    expect(handleRemovePairFromTeamGroup(makeState([pair(a, b, 'g1')], [G1]), 4)).toBeNull();
  });
});

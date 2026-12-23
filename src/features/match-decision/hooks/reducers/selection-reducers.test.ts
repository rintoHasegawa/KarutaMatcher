// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { REFERENCE_PERIOD_TYPES } from '@/constants/match';

import type { MatchPair, MatchPlayer } from '../../utils/types';
import type { MatchDecisionState, PlayerSelection } from '../use-match-decision';

import { createPair } from './pair-helpers';
import { handleSelectPairPlayer, handleSelectSidebarPlayer } from './selection-reducers';

function player(id: string): MatchPlayer {
  return { id, name: id, rank: 'C', grade_option_id: null, name_kana: '', is_active: true };
}

const [a, b, c, d, e, f, g] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(player);

function makeState(decidedPairs: MatchPair[], selection: PlayerSelection | null): MatchDecisionState {
  return {
    allPlayers: [a, b, c, d, e, f, g],
    selectedIds: new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g']),
    decidedPairs,
    lockedIndices: new Set<number>(),
    selection,
    restPlayer: null,
    restLocked: false,
    referencePeriod: { type: REFERENCE_PERIOD_TYPES.ALL },
    searchTimeLimit: 3000,
    preferences: new Map(),
    saving: false,
    error: null,
    previousPairing: null,
    teamGroups: [],
  };
}

// 3 組目（添字 2）の選手を選んだままそのペアが無くなった状態．削除・対戦決定は selection を消すが，
// 古い選択が残っても壊れないことを防御として確かめる
const stalePairSelection: PlayerSelection = { source: 'pair', playerId: 'e', pairIndex: 2, position: 'player1' };

describe('handleSelectSidebarPlayer（前回の選択がペア）', () => {
  test('選択していたペアが既に無い（添字が範囲外）なら，例外を投げず選択解除だけ行う', () => {
    const pairs = [createPair(a, b), createPair(c, d)];
    const prev = makeState(pairs, stalePairSelection);
    const result = handleSelectSidebarPlayer(prev, 'g');
    expect(result).toEqual({ selection: null });
  });
});

describe('handleSelectPairPlayer（前回の選択もペア）', () => {
  test('前回選択していたペアが既に無い（添字が範囲外）なら，例外を投げず選択解除だけ行う', () => {
    const pairs = [createPair(a, b), createPair(c, d)];
    const prev = makeState(pairs, stalePairSelection);
    const result = handleSelectPairPlayer(prev, 0, 'player1', 'a');
    expect(result).toEqual({ selection: null });
  });
});

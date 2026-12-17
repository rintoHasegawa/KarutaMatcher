import {
  DEFAULT_SEARCH_TIME_LIMIT_MS,
  REFERENCE_PERIOD_TYPES,
} from '@/constants/match';

import { mapById } from '@/utils/collection';

import type {
  MatchPlayer,
  MatchPair,
  MatchPreference,
  PreferenceMap,
  ReferencePeriod,
  TeamGroup,
} from '../utils/types';
import { calculateRankDiff } from '../utils/scoring';

import type { MatchDecisionState } from './use-match-decision';

export const SESSION_KEY = 'matchDecisionState';

/** sessionStorage に保存する形式（IDベース） */
type SerializedState = {
  pairs: { player1Id: string; player2Id: string; note: string; teamGroupId?: string }[];
  lockedIndices: number[];
  restPlayerId: string | null;
  restLocked: boolean;
  referencePeriod: ReferencePeriod;
  searchTimeLimit: number;
  preferences?: Record<string, MatchPreference>;
  teamGroups?: TeamGroup[];
};

type PersistedDecisionState = Pick<
  MatchDecisionState,
  | 'decidedPairs'
  | 'lockedIndices'
  | 'restPlayer'
  | 'restLocked'
  | 'referencePeriod'
  | 'searchTimeLimit'
  | 'preferences'
  | 'teamGroups'
>;

export function saveToSession(state: PersistedDecisionState): void {
  const data: SerializedState = {
    pairs: state.decidedPairs.map((p) => ({
      player1Id: p.player1.id,
      player2Id: p.player2.id,
      note: p.note,
      ...(p.teamGroupId !== undefined ? { teamGroupId: p.teamGroupId } : {}),
    })),
    lockedIndices: [...state.lockedIndices],
    restPlayerId: state.restPlayer?.id ?? null,
    restLocked: state.restLocked,
    referencePeriod: state.referencePeriod,
    searchTimeLimit: state.searchTimeLimit,
    preferences: Object.fromEntries(state.preferences),
    teamGroups: state.teamGroups,
  };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
}

function loadFromSession(): SerializedState | null {
  if (typeof window === 'undefined') return null;
  const stored = sessionStorage.getItem(SESSION_KEY);
  if (!stored) return null;
  try {
    return JSON.parse(stored) as SerializedState;
  } catch {
    return null;
  }
}

/** 初期状態を構築する（sessionStorage から復元） */
export function buildInitialState(
  allPlayers: MatchPlayer[],
  initialSelectedIds?: Set<string>,
): MatchDecisionState {
  const selectedIds = initialSelectedIds ?? new Set<string>();
  const base: MatchDecisionState = {
    allPlayers,
    selectedIds,
    decidedPairs: [],
    lockedIndices: new Set<number>(),
    selection: null,
    restPlayer: null,
    restLocked: false,
    referencePeriod: { type: REFERENCE_PERIOD_TYPES.ALL },
    searchTimeLimit: DEFAULT_SEARCH_TIME_LIMIT_MS,
    preferences: new Map(),
    saving: false,
    error: null,
    previousPairing: null,
    teamGroups: [],
  };

  // sessionStorage から復元
  const saved = loadFromSession();
  if (!saved) return base;

  const playerMap = mapById(allPlayers);

  // ペアを復元（両選手が参加者に含まれる場合のみ）
  const restoredPairs: MatchPair[] = [];
  const restoredLocked = new Set<number>();
  const savedLockedSet = new Set(saved.lockedIndices);

  for (let i = 0; i < saved.pairs.length; i++) {
    const sp = saved.pairs[i];
    const p1 = playerMap.get(sp.player1Id);
    const p2 = playerMap.get(sp.player2Id);
    if (p1 && p2 && selectedIds.has(p1.id) && selectedIds.has(p2.id)) {
      const newIndex = restoredPairs.length;
      restoredPairs.push({
        player1: p1,
        player2: p2,
        rankDiff: calculateRankDiff(p1.rank, p2.rank),
        note: sp.note,
        ...(sp.teamGroupId !== undefined ? { teamGroupId: sp.teamGroupId } : {}),
      });
      if (savedLockedSet.has(i)) restoredLocked.add(newIndex);
    }
  }

  // 休み選手を復元
  const restPlayer = saved.restPlayerId
    ? (playerMap.get(saved.restPlayerId) ?? null)
    : null;
  const isOddCount = selectedIds.size % 2 !== 0;
  const validRest = isOddCount && restPlayer && selectedIds.has(restPlayer.id) ? restPlayer : null;

  const restoredPreferences: PreferenceMap = new Map(
    Object.entries(saved.preferences ?? {}) as [string, MatchPreference][],
  );

  return {
    ...base,
    decidedPairs: restoredPairs,
    lockedIndices: restoredLocked,
    restPlayer: validRest,
    restLocked: validRest ? (saved.restLocked ?? false) : false,
    referencePeriod: saved.referencePeriod,
    searchTimeLimit: saved.searchTimeLimit,
    preferences: restoredPreferences,
    teamGroups: saved.teamGroups ?? [],
  };
}

/**
 * 対戦決定の下書きへの操作（純粋関数）．
 *
 * 他の人が先に下書きを変えていたとき，画面は最新の下書きに自分の操作を適用し直してから送り直す．
 * 画面の添字（何番目のペアか）で操作を持つと，その間にペアが増減して別のペアに当たるため，
 * 操作は選手 ID で対象を指し，適用するときに最新の状態の添字へ解決してから既存の状態更新の関数を呼ぶ．
 * 切り替え（参加・固定・左右の入れ替え）は「反転する」ではなく「こうする」で持つ
 * （2 人が同時に同じ操作をしても打ち消し合わない）
 */

import {
  handleAddPairsToTeamGroup,
  handleClearAllPairs,
  handleClearAllPreferences,
  handleCreateTeamGroup,
  handleDissolveTeamGroup,
  handleRemovePair,
  handleRemovePairFromTeamGroup,
  handleReplaceRestFromSidebar,
  handleReplaceWithUnmatched,
  handleSelectSidebarPlayer,
  handleSetPreference,
  handleSetRestPlayer,
  handleSwapPairSides,
  handleSwapPlayers,
  handleSwapWithRest,
  handleToggleLock,
  handleToggleRestLock,
} from '../hooks/match-decision-reducers';
import type { MatchDecisionState } from '../hooks/use-match-decision';
import { dehydrateDraft, hydrateDraft, isSameDraft, normalizeDraft, type DraftState } from './draft-state';
import type { MatchPair, MatchPlayer, MatchPreference, ReferencePeriod, TeamGroup } from './types';

/** ペアの指定（2 人の選手 ID．左右の順は問わない） */
export type PairRef = { p1: string; p2: string };

/** 下書きへの操作 */
export type DraftAction =
  // 参加者・出欠
  | { type: 'setParticipant'; playerId: string; on: boolean }
  | { type: 'addParticipants'; playerIds: string[] }
  | { type: 'clearParticipants' }
  | { type: 'applyAttendanceSlot'; choiceId: string; playerIds: string[] }
  /** 読み直した出欠で，適用するときに選ばれている時間帯の参加者を選び直す（読み直しを待つ間に他の人が替えた時間帯を戻さない） */
  | { type: 'refreshAttendanceSlots'; slots: { choiceId: string; playerIds: string[] }[] }
  | { type: 'setAttendanceChoice'; choiceId: string | null }
  // ペア
  | { type: 'createPair'; playerIds: [string, string] }
  /** ペアの選手 outId を，未対戦の選手 inId に替える */
  | { type: 'replacePlayer'; outId: string; inId: string }
  /** ペアの選手 a と b を入れ替える．partners は操作したときのそれぞれの相手（適用済みかの判定に使う） */
  | { type: 'swapPlayers'; a: string; b: string; partners: { a: string; b: string } }
  | { type: 'setPairSides'; p1: string; p2: string }
  | { type: 'removePair'; pair: PairRef }
  | { type: 'clearPairs' }
  | { type: 'setPairLocked'; pair: PairRef; locked: boolean }
  // 休み
  /** ペアの選手を休みにする．restId は操作したときの休みの選手（いれば入れ替わりでペアに入る） */
  | { type: 'movePlayerToRest'; playerId: string; restId: string | null }
  /** 未対戦の選手を休みにする */
  | { type: 'assignRest'; playerId: string }
  | { type: 'clearRest'; playerId: string }
  | { type: 'setRestLocked'; playerId: string; locked: boolean }
  // 設定・希望
  | { type: 'setReferencePeriod'; period: ReferencePeriod }
  | { type: 'setPreference'; playerId: string; preference: MatchPreference | null }
  | { type: 'clearPreferences' }
  // 団体戦
  | { type: 'createTeamGroup'; group: TeamGroup; pairs: PairRef[] }
  | { type: 'dissolveTeamGroup'; groupId: string }
  | { type: 'addPairsToTeamGroup'; groupId: string; pairs: PairRef[] }
  | { type: 'removePairFromTeamGroup'; pair: PairRef }
  // 自動の組み合わせ（端末で計算した結果．乱数と時間切れで結果が変わるため，適用し直すときに計算はやり直さない）
  | {
      type: 'applyDecision';
      /** fromLocked は計算したときに固定されていたペア */
      pairs: (PairRef & { note: string; fromLocked: boolean })[];
      restPlayerId: string | null;
      restLocked: boolean;
      previousPairing: PairRef[] | null;
    };

/** 状態の更新．null は「操作の対象が変わっていて適用できない」．{} は「すでにそうなっている」 */
type Update = Partial<MatchDecisionState> | null;

/**
 * 下書きに操作を適用する
 * @param draft - 正規化済みの下書き
 * @returns 適用後の下書き．すでにその状態なら渡した draft をそのまま，対象が変わっていて適用できなければ null
 */
export function applyDraftAction(
  draft: DraftState,
  action: DraftAction,
  players: MatchPlayer[],
): DraftState | null {
  const next = applyToDraft(draft, action, players);
  if (next === null) return null;
  const live = new Set(players.map((p) => p.id));
  const normalized = normalizeDraft(next, live);
  return isSameDraft(normalized, draft) ? draft : normalized;
}

/**
 * 操作を適用すると消えるペアの数．消える条件をここで決めず，適用した結果と比べて数える
 * @param draft - 正規化済みの下書き
 */
export function countLostPairs(draft: DraftState, action: DraftAction, players: MatchPlayer[]): number {
  const next = applyDraftAction(draft, action, players);
  if (!next) return 0;
  const key = ({ p1, p2 }: PairRef) => [p1, p2].sort().join();
  const kept = new Set(next.pairs.map(key));
  return draft.pairs.filter((pair) => !kept.has(key(pair))).length;
}

function applyToDraft(draft: DraftState, action: DraftAction, players: MatchPlayer[]): DraftState | null {
  // 参加者・出欠の時間帯は既存の状態更新の関数に無いため，下書きを直接書き換える
  // （外れた選手のペア・休みは normalizeDraft が落とす）
  switch (action.type) {
    case 'setParticipant': {
      const ids = draft.participantIds.filter((id) => id !== action.playerId);
      return { ...draft, participantIds: action.on ? [...new Set([...draft.participantIds, action.playerId])] : ids };
    }
    case 'addParticipants':
      return { ...draft, participantIds: [...new Set([...draft.participantIds, ...action.playerIds])] };
    case 'clearParticipants':
      return { ...draft, participantIds: [] };
    case 'applyAttendanceSlot':
      return { ...draft, attendanceChoiceId: action.choiceId, participantIds: action.playerIds };
    case 'refreshAttendanceSlots': {
      const slot = action.slots.find((s) => s.choiceId === draft.attendanceChoiceId);
      return slot ? { ...draft, participantIds: slot.playerIds } : draft;
    }
    case 'setAttendanceChoice':
      return { ...draft, attendanceChoiceId: action.choiceId };
    default: {
      const state = hydrateDraft(draft, players);
      const update = updateState(state, action);
      return update && dehydrateDraft({ ...state, ...update }, draft.attendanceChoiceId);
    }
  }
}

type StateAction = Exclude<
  DraftAction,
  {
    type:
      | 'setParticipant'
      | 'addParticipants'
      | 'clearParticipants'
      | 'applyAttendanceSlot'
      | 'refreshAttendanceSlots'
      | 'setAttendanceChoice';
  }
>;

function updateState(state: MatchDecisionState, action: StateAction): Update {
  switch (action.type) {
    case 'createPair': {
      const [a, b] = action.playerIds;
      if (findPairIndex(state.decidedPairs, { p1: a, p2: b }) >= 0) return {};
      if (a === b || !isUnmatched(state, a) || !isUnmatched(state, b)) return null;
      return handleSelectSidebarPlayer({ ...state, selection: { source: 'sidebar', playerId: a } }, b);
    }
    case 'replacePlayer': {
      const slot = findSlot(state.decidedPairs, action.outId);
      if (!slot || !isUnmatched(state, action.inId)) return null;
      return handleReplaceWithUnmatched(state, slot.pairIndex, slot.position, action.inId);
    }
    case 'swapPlayers': {
      const slotA = findSlot(state.decidedPairs, action.a);
      const slotB = findSlot(state.decidedPairs, action.b);
      if (!slotA || !slotB) return null;
      // 同じペアの中の入れ替えは左右の入れ替えで，操作のときの向きが分からないため setPairSides で送る
      if (slotA.pairIndex === slotB.pairIndex) return null;
      if (slotA.partnerId === action.partners.b && slotB.partnerId === action.partners.a) return {};
      if (state.lockedIndices.has(slotA.pairIndex) || state.lockedIndices.has(slotB.pairIndex)) return null;
      return handleSwapPlayers(state, slotA.pairIndex, slotA.position, action.b);
    }
    case 'setPairSides': {
      const index = findPairIndex(state.decidedPairs, action);
      if (index < 0) return null;
      return state.decidedPairs[index].player1.id === action.p1 ? {} : handleSwapPairSides(state, index);
    }
    case 'removePair': {
      const index = findPairIndex(state.decidedPairs, action.pair);
      // 他の人が先に解除した・組み替えたなら，この 2 人のペアはもう無い
      if (index < 0) return {};
      return state.lockedIndices.has(index) ? null : handleRemovePair(state, index);
    }
    case 'clearPairs':
      return handleClearAllPairs();
    case 'setPairLocked': {
      const index = findPairIndex(state.decidedPairs, action.pair);
      if (index < 0) return null;
      return state.lockedIndices.has(index) === action.locked ? {} : handleToggleLock(state, index);
    }
    case 'movePlayerToRest': {
      if (state.restPlayer?.id === action.playerId) return {};
      // 他の人が休みを替えていたら，選んでいない選手をペアに入れてしまうため捨てる
      if ((state.restPlayer?.id ?? null) !== action.restId) return null;
      const slot = findSlot(state.decidedPairs, action.playerId);
      if (!slot || state.lockedIndices.has(slot.pairIndex)) return null;
      return handleSwapWithRest(state, slot.pairIndex, slot.position);
    }
    case 'assignRest':
      if (state.restPlayer?.id === action.playerId) return {};
      if (!isUnmatched(state, action.playerId)) return null;
      return handleReplaceRestFromSidebar(state, action.playerId);
    case 'clearRest':
      if (state.restPlayer?.id !== action.playerId) return {};
      return state.restLocked ? null : handleSetRestPlayer(state, null);
    case 'setRestLocked':
      // 他の人が休みを替えていたら，替わった後の選手を固定しない
      if (state.restPlayer?.id !== action.playerId) return null;
      return state.restLocked === action.locked ? {} : handleToggleRestLock(state);
    case 'setReferencePeriod':
      return { referencePeriod: action.period };
    case 'setPreference':
      return handleSetPreference(state, action.playerId, action.preference);
    case 'clearPreferences':
      return handleClearAllPreferences();
    case 'createTeamGroup':
      if (state.teamGroups?.some((g) => g.id === action.group.id)) return {};
      return handleCreateTeamGroup(state, findPairIndices(state.decidedPairs, action.pairs), action.group);
    case 'dissolveTeamGroup':
      return handleDissolveTeamGroup(state, action.groupId);
    case 'addPairsToTeamGroup':
      return handleAddPairsToTeamGroup(state, action.groupId, findPairIndices(state.decidedPairs, action.pairs));
    case 'removePairFromTeamGroup': {
      const index = findPairIndex(state.decidedPairs, action.pair);
      if (index < 0) return null;
      return state.decidedPairs[index].teamGroupId === undefined ? {} : handleRemovePairFromTeamGroup(state, index);
    }
    case 'applyDecision':
      return applyDecision(state, action);
  }
}

/**
 * 自動の組み合わせの結果を適用する．計算している間に他の人が固定したペア・休みは残し，
 * 結果のうちそれらの選手や参加者でなくなった選手を含むペアを捨てる（余った選手は未対戦になる）
 */
function applyDecision(
  state: MatchDecisionState,
  action: Extract<DraftAction, { type: 'applyDecision' }>,
): Update {
  const playerMap = new Map(state.allPlayers.map((p) => [p.id, p]));
  const pairs = state.decidedPairs.filter((_, i) => state.lockedIndices.has(i));
  const lockedCount = pairs.length;
  const placed = new Set(pairs.flatMap((pair) => [pair.player1.id, pair.player2.id]));

  const isFree = (id: string) => state.selectedIds.has(id) && playerMap.has(id) && !placed.has(id);
  let restPlayer = state.restLocked ? state.restPlayer : null;
  let restLocked = restPlayer !== null;
  if (!restPlayer && action.restPlayerId && isFree(action.restPlayerId)) {
    restPlayer = playerMap.get(action.restPlayerId) ?? null;
    restLocked = action.restLocked;
  }
  if (restPlayer) placed.add(restPlayer.id);

  for (const { p1, p2, note, fromLocked } of action.pairs) {
    if (!isFree(p1) || !isFree(p2)) continue;
    placed.add(p1);
    placed.add(p2);
    // 計算の間に固定だけが外されたペアは，団体戦の所属を保つため今のペアをそのまま残す
    const current = fromLocked ? state.decidedPairs[findPairIndex(state.decidedPairs, { p1, p2 })] : undefined;
    // rankDiff は下書きに入れず表示のたびに計算するため，ここでは仮の値でよい
    pairs.push(current ?? { player1: playerMap.get(p1)!, player2: playerMap.get(p2)!, rankDiff: 0, note });
  }

  return {
    decidedPairs: pairs,
    lockedIndices: new Set(Array.from({ length: lockedCount }, (_, i) => i)),
    restPlayer,
    restLocked,
    previousPairing:
      action.previousPairing?.map(({ p1, p2 }) => ({ player1Id: p1, player2Id: p2 })) ?? null,
  };
}

/** ペア内の選手の位置 */
type Slot = { pairIndex: number; position: 'player1' | 'player2'; partnerId: string };

/** 選手が入っているペアの位置を探す（ペアに入っていなければ null） */
export function findSlot(pairs: MatchPair[], playerId: string): Slot | null {
  const pairIndex = pairs.findIndex((p) => p.player1.id === playerId || p.player2.id === playerId);
  if (pairIndex < 0) return null;
  const pair = pairs[pairIndex];
  return pair.player1.id === playerId
    ? { pairIndex, position: 'player1', partnerId: pair.player2.id }
    : { pairIndex, position: 'player2', partnerId: pair.player1.id };
}

/** 2 人のペアの添字を探す（左右の順は問わない．無ければ -1） */
export function findPairIndex(pairs: MatchPair[], { p1, p2 }: PairRef): number {
  return pairs.findIndex(
    ({ player1, player2 }) =>
      (player1.id === p1 && player2.id === p2) || (player1.id === p2 && player2.id === p1),
  );
}

function findPairIndices(pairs: MatchPair[], refs: PairRef[]): number[] {
  return refs.map((ref) => findPairIndex(pairs, ref)).filter((i) => i >= 0);
}

/** 参加者で，ペアにも休みにも入っていないか */
export function isUnmatched(state: MatchDecisionState, playerId: string): boolean {
  return (
    state.selectedIds.has(playerId) &&
    state.restPlayer?.id !== playerId &&
    findSlot(state.decidedPairs, playerId) === null
  );
}

/** ペアの指定を作る */
export function pairRef(pair: MatchPair): PairRef {
  return { p1: pair.player1.id, p2: pair.player2.id };
}

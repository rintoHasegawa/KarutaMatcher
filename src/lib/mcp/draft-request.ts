import { MIN_PARTICIPANTS } from '@/constants/match';
import { MATCH_DRAFT_MAX_PARTICIPANTS } from '@/constants/match-draft';
import { MCP_DRAFT_PROBLEM_MESSAGES } from '@/constants/mcp';
import type { DraftState } from '@/features/match-decision/utils/draft-state';
import type { MatchPlayer, MatchPreference } from '@/features/match-decision/utils/types';
import { mapById } from '@/utils/collection';
import { isUuid } from '@/utils/uuid';

import type { WriteRejection } from './write-data';

/** 組の指定（左右の順は問わない） */
export type PairInput = { player1_id: string; player2_id: string };

/** 組み合わせの下書きの指定（create_match_draft） */
export type MatchDraftInput = {
  /** 参加者（省略すると今の下書きの参加者） */
  participant_ids?: string[];
  /** 必ず組む 2 人（残りはアプリが決める） */
  pairs?: PairInput[];
  rest_player_id?: string;
  /** 対戦希望（省略すると今の下書きの希望を引き継ぐ） */
  preferences?: { player_id: string; preference: MatchPreference }[];
  /** 置き換えを確かめたときに利用者に見せた下書きの version */
  replace_version?: number;
};

/** 組み合わせに指定できない理由（DB 関数 mcp_save_match_draft の reason と，アプリだけで確かめるもの） */
export type DraftProblem = keyof typeof MCP_DRAFT_PROBLEM_MESSAGES;

/** 指定できない理由を，当てはまる選手を付けてツールの結果の形にする */
export function invalidInput(reason: DraftProblem, playerIds: (string | null)[], players: MatchPlayer[]): WriteRejection {
  const message = MCP_DRAFT_PROBLEM_MESSAGES[reason];
  // 結果には入力の自由文を含めない（ID の形のものだけを返す）
  const ids = [...new Set(playerIds.filter(isUuid))];
  if (ids.length === 0) return { ok: false, message };
  const playerMap = mapById(players);
  return {
    ok: false,
    message,
    data: { reason, players: ids.map((id) => ({ id, name: playerMap.get(id)?.name ?? null })) },
  };
}

/** 指定を確かめた結果（ID は選手の一覧にある表記に揃える） */
export type ResolvedRequest = {
  participantIds: string[];
  pairs: { p1: string; p2: string }[];
  restPlayerId: string | null;
  preferences: DraftState['preferences'];
};

/**
 * 指定を今の下書きと合わせて確かめる（計算の前に断るため．書くときに DB 関数がもう一度確かめる）
 * @returns 確かめた指定か，指定できない理由
 */
export function resolveRequest(
  input: MatchDraftInput,
  current: DraftState,
  players: MatchPlayer[],
): ResolvedRequest | WriteRejection {
  const live = new Set(players.map((p) => p.id));
  const reject = (reason: DraftProblem, ids: string[] = []) => invalidInput(reason, ids, players);
  // DB の UUID は小文字で返るため，大文字で渡された ID も同じ選手として扱う
  const normalizeId = (id: string) => id.toLowerCase();

  const participantIds = input.participant_ids?.map(normalizeId) ?? current.participantIds;
  if (input.participant_ids === undefined && participantIds.length === 0) return reject('no_draft_participants');
  const unknown = participantIds.filter((id) => !live.has(id));
  if (unknown.length > 0) return reject('participant_not_found', unknown);
  const repeated = findRepeated(participantIds);
  if (repeated.length > 0) return reject('duplicate_participant', repeated);
  if (participantIds.length < MIN_PARTICIPANTS) return reject('too_few_participants');
  if (participantIds.length > MATCH_DRAFT_MAX_PARTICIPANTS) return reject('too_many_participants');

  const participants = new Set(participantIds);
  const outsiders = (ids: string[]) => ids.filter((id) => !participants.has(id));

  const pairs = (input.pairs ?? []).map((p) => ({ p1: normalizeId(p.player1_id), p2: normalizeId(p.player2_id) }));
  const pairedIds = pairs.flatMap(({ p1, p2 }) => [p1, p2]);
  const selfPairs = pairs.filter(({ p1, p2 }) => p1 === p2).map(({ p1 }) => p1);
  if (selfPairs.length > 0) return reject('pair_same_player', selfPairs);
  if (outsiders(pairedIds).length > 0) return reject('pair_not_participant', outsiders(pairedIds));
  if (findRepeated(pairedIds).length > 0) return reject('pair_duplicate_player', findRepeated(pairedIds));

  const restPlayerId = input.rest_player_id === undefined ? null : normalizeId(input.rest_player_id);
  if (restPlayerId !== null) {
    if (!participants.has(restPlayerId)) return reject('rest_not_participant', [restPlayerId]);
    if (pairedIds.includes(restPlayerId)) return reject('rest_in_pair', [restPlayerId]);
    if (participantIds.length % 2 === 0) return reject('rest_with_even_participants', [restPlayerId]);
  }

  if (input.preferences === undefined) {
    const kept = Object.entries(current.preferences).filter(([id]) => participants.has(id));
    return { participantIds, pairs, restPlayerId, preferences: Object.fromEntries(kept) };
  }
  const preferenceIds = input.preferences.map((p) => normalizeId(p.player_id));
  if (outsiders(preferenceIds).length > 0) return reject('preference_not_participant', outsiders(preferenceIds));
  if (findRepeated(preferenceIds).length > 0) return reject('duplicate_preference', findRepeated(preferenceIds));
  return {
    participantIds,
    pairs,
    restPlayerId,
    preferences: Object.fromEntries(input.preferences.map((p) => [normalizeId(p.player_id), p.preference])),
  };
}

function findRepeated(ids: string[]): string[] {
  return ids.filter((id, i) => ids.indexOf(id) !== i);
}

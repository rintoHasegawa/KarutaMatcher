import type { SupabaseClient } from '@supabase/supabase-js';

import { DEFAULT_RECENT_DAYS, REFERENCE_PERIOD_TYPES } from '@/constants/match';
import { MCP_DRAFT_SEARCH_TIME_LIMIT_MS } from '@/constants/mcp';
import { computeDecision } from '@/features/match-decision/hooks/match-decision-compute';
import {
  dehydrateDraft,
  hydrateDraft,
  type DraftPair,
  type DraftState,
} from '@/features/match-decision/utils/draft-state';
import { pairKey } from '@/features/match-decision/utils/scoring';
import type { MatchPlayer, ReferencePeriod } from '@/features/match-decision/utils/types';
import { fetchOrgMatches, fetchOrgRests } from '@/lib/supabase/match';
import type { Database } from '@/types/database';
import { jstDateKey, shiftDateKey } from '@/utils/jst-time';

import type { ResolvedRequest } from './draft-request';
import { McpDataError } from './tool-data';

type Client = SupabaseClient<Database>;

/**
 * 計算に使う履歴を，画面（useDecisionHistory）と同じ範囲で取得する
 * @param period - 下書きの参照期間
 */
export async function fetchHistory(supabase: Client, orgId: string, period: ReferencePeriod) {
  const days = period.days ?? DEFAULT_RECENT_DAYS;
  // 計算の中の日数の絞り込みはサーバーの時計（UTC）で数えるため，日本時間の朝は 1 日多く含む．先に日本時間で絞っておく
  const dateFrom =
    period.type === REFERENCE_PERIOD_TYPES.RECENT_DAYS && isReasonableDays(days)
      ? shiftDateKey(jstDateKey(new Date()), 1 - days)
      : null;
  const [{ matches, error: matchError }, { rests, error: restError }] = await Promise.all([
    fetchOrgMatches(supabase, orgId, { dateFrom }),
    fetchOrgRests(supabase, orgId),
  ]);
  if (matchError) throw new McpDataError('match_draft:matches', matchError);
  if (restError) throw new McpDataError('match_draft:rests', restError);
  return { matches: matches ?? [], rests: rests ?? [] };
}

/** 日付の計算ができる日数か（下書きには任意の数値が入りうる） */
function isReasonableDays(days: number): boolean {
  const MAX_DAYS = 100_000;
  return Number.isInteger(days) && days >= 1 && days <= MAX_DAYS;
}

/**
 * 画面の「対戦を決める」と同じ計算で組み合わせを決める。
 * 指定された組と休みは画面の「固定」と同じ扱いで，残りを決める。固定は結果にも残す（人が画面で組み直しても崩れないように）．
 * ただし参加者の全員分の組が指定されたときは固定しない（直すときに 1 組ずつ固定を外す手間をかけさせないため）
 */
export function decidePairs(
  current: DraftState,
  request: ResolvedRequest,
  players: MatchPlayer[],
  history: Awaited<ReturnType<typeof fetchHistory>>,
): DraftState {
  // 備考に入るのは連続対戦の印だけ（画面に備考の入力欄は無い）．同じ 2 人の組が残るなら引き継ぐ
  const noteByPair = new Map(current.pairs.map((pair) => [pairKey(pair.p1, pair.p2), pair.note]));
  const specified: DraftPair[] = request.pairs.map((pair) => ({
    ...pair,
    note: noteByPair.get(pairKey(pair.p1, pair.p2)) ?? '',
    locked: true,
  }));

  const state = hydrateDraft(
    {
      ...current,
      participantIds: request.participantIds,
      pairs: specified,
      restPlayerId: request.restPlayerId,
      restLocked: request.restPlayerId !== null,
      preferences: request.preferences,
      teamGroups: [],
    },
    players,
  );
  const decided = dehydrateDraft(
    computeDecision({ ...state, searchTimeLimit: MCP_DRAFT_SEARCH_TIME_LIMIT_MS }, history.matches, history.rests),
    current.attendanceChoiceId,
  );

  const coversEveryone = specified.length === Math.floor(request.participantIds.length / 2);
  if (!coversEveryone) return decided;
  return { ...decided, pairs: decided.pairs.map((pair) => ({ ...pair, locked: false })), restLocked: false };
}

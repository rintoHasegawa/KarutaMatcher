import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import { CONSECUTIVE_MATCH_NOTE, MATCH_PREFERENCE_LABELS } from '@/constants/match';
import { MCP_DRAFT_MESSAGES, MCP_DRAFT_PROBLEM_MESSAGES } from '@/constants/mcp';
import {
  currentDraft,
  emptyDraft,
  latestDate,
  normalizeDraft,
  parseDraft,
  unmatchedPlayerIds,
  type DraftState,
} from '@/features/match-decision/utils/draft-state';
import { toMatchPlayer, type MatchPlayer } from '@/features/match-decision/utils/types';
import { fetchOrgPlayerList } from '@/lib/supabase/player';
import type { Database } from '@/types/database';
import { mapById } from '@/utils/collection';
import { jstDateKey } from '@/utils/jst-time';

import { decidePairs, fetchHistory } from './draft-decision';
import { invalidInput, resolveRequest, type DraftProblem, type MatchDraftInput } from './draft-request';
import { McpDataError } from './tool-data';
import { denied, deniedSchema, type WriteOutcome, type WriteRejection } from './write-data';

type Client = SupabaseClient<Database>;

/** 読んだ下書き．draft は画面に出るのと同じ内容（前の日のものは空・今いない選手は除いた） */
type LoadedDraft = { version: number; date: string; updatedAt: string | null; draft: DraftState };

/** この処理が知らない新しい形式の下書き */
class UnsupportedDraftError extends Error {}

const saveDraftResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    version: z.number(),
    date: z.string(),
    state: z.unknown(),
    updated_at: z.string(),
  }),
  z.object({
    status: z.enum(['needs_confirmation', 'changed_since_confirmation', 'changed', 'unsupported_format']),
  }),
  z.object({
    status: z.literal('invalid_input'),
    reason: z.enum(Object.keys(MCP_DRAFT_PROBLEM_MESSAGES) as [DraftProblem, ...DraftProblem[]]),
    player_ids: z.array(z.string().nullable()),
  }),
  deniedSchema,
]);

const checkWriteResultSchema = z.discriminatedUnion('status', [z.object({ status: z.literal('ok') }), deniedSchema]);

/** 今いる選手（画面の選手の一覧と同じく，非アクティブを含み，削除済みを除く） */
async function fetchPlayers(supabase: Client, orgId: string): Promise<MatchPlayer[]> {
  const { players, error } = await fetchOrgPlayerList(supabase, orgId, { activeFilter: 'all' });
  if (error) throw new McpDataError('match_draft:players', error);
  return (players ?? []).map(toMatchPlayer);
}

/** 保存されている state を，画面に出るのと同じ内容にする（形が崩れていれば画面と同じく空として扱う） */
function toLoadedDraft(
  row: { version: number; date: string; state: unknown; updated_at: string } | null,
  players: MatchPlayer[],
): LoadedDraft {
  const today = jstDateKey(new Date());
  if (!row) return { version: 0, date: today, updatedAt: null, draft: emptyDraft() };

  const parsed = parseDraft(row.state);
  if (!parsed.ok && parsed.reason === 'unsupported') throw new UnsupportedDraftError();
  if (!parsed.ok) console.error('MCP match draft has invalid state and was treated as empty');

  const saved = { date: row.date, draft: parsed.ok ? parsed.draft : emptyDraft(), updatedAt: row.updated_at };
  return {
    version: row.version,
    date: latestDate(row.date, today),
    updatedAt: row.updated_at,
    draft: normalizeDraft(currentDraft(saved, today), new Set(players.map((p) => p.id))),
  };
}

async function loadDraft(supabase: Client, orgId: string, players: MatchPlayer[]): Promise<LoadedDraft> {
  const { data, error } = await supabase
    .from('match_drafts')
    .select('version, date, state, updated_at')
    .eq('org_id', orgId)
    .maybeSingle();
  if (error) throw new McpDataError('match_draft', error);
  return toLoadedDraft(data, players);
}

/** 下書きを，選手の名前を付けてツールの結果の形にする */
function describeDraft({ version, date, updatedAt, draft }: LoadedDraft, players: MatchPlayer[]) {
  const playerMap = mapById(players);
  const ref = (id: string) => ({ id, name: playerMap.get(id)?.name ?? null, rank: playerMap.get(id)?.rank ?? null });
  const teams = new Map(draft.teamGroups.map((g) => [g.id, { team1_name: g.team1Name, team2_name: g.team2Name }]));

  return {
    /** 下書きが書き換わるたびに 1 増える番号（まだ無ければ 0） */
    version,
    date,
    updated_at: updatedAt,
    participants: draft.participantIds.map(ref),
    pairs: draft.pairs.map((pair) => ({
      player1: ref(pair.p1),
      player2: ref(pair.p2),
      locked: pair.locked,
      note: pair.note,
      team_match: (pair.teamGroupId !== undefined && teams.get(pair.teamGroupId)) || null,
    })),
    rest_player: draft.restPlayerId ? { ...ref(draft.restPlayerId), locked: draft.restLocked } : null,
    unmatched_players: unmatchedPlayerIds(draft).map(ref),
    preferences: Object.entries(draft.preferences).map(([id, preference]) => ({
      player_id: id,
      name: playerMap.get(id)?.name ?? null,
      preference,
      label: MATCH_PREFERENCE_LABELS[preference],
    })),
  };
}

/** ツールの結果に入れる下書き */
export type DescribedDraft = ReturnType<typeof describeDraft>;

function unsupported(): WriteRejection {
  return { ok: false, message: MCP_DRAFT_MESSAGES.unsupported };
}

/** 今の下書き（get_match_draft）。まだ無い・前の日のものは，画面と同じく空として返す */
export async function getMatchDraft(supabase: Client, orgId: string): Promise<WriteOutcome<DescribedDraft>> {
  const players = await fetchPlayers(supabase, orgId);
  try {
    return { ok: true, data: describeDraft(await loadDraft(supabase, orgId, players), players) };
  } catch (error) {
    if (error instanceof UnsupportedDraftError) return unsupported();
    throw error;
  }
}

/** 決めかけの組か休みがあり，置き換えるには確認が要る下書きか（DB 関数 mcp_match_draft_in_progress と同じ判定） */
function isInProgress(draft: DraftState): boolean {
  return draft.pairs.length > 0 || draft.restPlayerId !== null;
}

/** 書かずに止めた理由と今の下書き（利用者に見せて確かめるためのもの） */
function stopWithCurrent(message: string, loaded: LoadedDraft, players: MatchPlayer[]): WriteRejection {
  const teamNotice = loaded.draft.teamGroups.length > 0 ? MCP_DRAFT_MESSAGES.teamMatchesWillBeDissolved : '';
  return { ok: false, message: `${message}${teamNotice}`, data: { current: describeDraft(loaded, players) } };
}

/** 下書きに入れた組み合わせと，入れる前の参加者 */
export type CreatedMatchDraft = {
  draft: DescribedDraft;
  previous_participants: DescribedDraft['participants'];
};

/**
 * 対戦の組み合わせを決めて，「対戦決定」の下書きに入れる（create_match_draft）。
 * 認可・検証・置き換えてよいかは DB 関数 mcp_save_match_draft が書くときに確かめる．ここで先に確かめるのは，
 * 計算の前に断り，利用者に見せる今の下書きを返すため。計算の間に下書きが変わっていたら書かずに止まる
 */
export async function createMatchDraft(
  supabase: Client,
  orgId: string,
  input: MatchDraftInput,
): Promise<WriteOutcome<CreatedMatchDraft>> {
  const { data: checkData, error: checkError } = await supabase.rpc('mcp_check_write', { p_org_id: orgId });
  if (checkError) throw new McpDataError('create_match_draft:check', checkError);
  const check = checkWriteResultSchema.parse(checkData);
  if (check.status !== 'ok') return denied(check.status);

  try {
    return await decideAndSave(supabase, orgId, input);
  } catch (error) {
    if (error instanceof UnsupportedDraftError) return unsupported();
    throw error;
  }
}

async function decideAndSave(
  supabase: Client,
  orgId: string,
  input: MatchDraftInput,
): Promise<WriteOutcome<CreatedMatchDraft>> {
  const players = await fetchPlayers(supabase, orgId);
  const current = await loadDraft(supabase, orgId, players);

  const request = resolveRequest(input, current.draft, players);
  if ('ok' in request) return request;
  if (input.replace_version !== undefined && input.replace_version !== current.version) {
    return stopWithCurrent(MCP_DRAFT_MESSAGES.changedSinceConfirmation, current, players);
  }
  if (input.replace_version === undefined && isInProgress(current.draft)) {
    return stopWithCurrent(MCP_DRAFT_MESSAGES.needsConfirmation, current, players);
  }

  const history = await fetchHistory(supabase, orgId, current.draft.referencePeriod);
  const decided = decidePairs(current.draft, request, players, history);

  const { data, error } = await supabase.rpc('mcp_save_match_draft', {
    p_org_id: orgId,
    p_expected_version: current.version,
    p_participant_ids: decided.participantIds,
    p_pairs: decided.pairs.map((pair) => ({
      player1_id: pair.p1,
      player2_id: pair.p2,
      locked: pair.locked,
      consecutive: pair.note === CONSECUTIVE_MATCH_NOTE,
    })),
    p_rest_player_id: decided.restPlayerId,
    p_rest_locked: decided.restLocked,
    p_preferences: decided.preferences,
    p_replace_version: input.replace_version ?? null,
  });
  if (error) throw new McpDataError('create_match_draft', error);
  const result = saveDraftResultSchema.parse(data);

  // 計算の間に下書きが変わったときなので，読み直した内容を見せる
  const stopWithLatest = async (message: string) =>
    stopWithCurrent(message, await loadDraft(supabase, orgId, players), players);

  switch (result.status) {
    case 'ok':
      return {
        ok: true,
        data: {
          draft: describeDraft(toLoadedDraft(result, players), players),
          previous_participants: describeDraft(current, players).participants,
        },
      };
    case 'needs_confirmation':
      return stopWithLatest(MCP_DRAFT_MESSAGES.needsConfirmation);
    case 'changed_since_confirmation':
      return stopWithLatest(MCP_DRAFT_MESSAGES.changedSinceConfirmation);
    case 'changed':
      return stopWithLatest(MCP_DRAFT_MESSAGES.changedWhileDeciding);
    case 'unsupported_format':
      return unsupported();
    case 'invalid_input':
      return invalidInput(result.reason, result.player_ids, players);
    default:
      return denied(result.status);
  }
}

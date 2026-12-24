import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import { MCP_MESSAGES, MCP_PLAYER_PROBLEM_MESSAGES, MCP_RESULT_PROBLEM_MESSAGES } from '@/constants/mcp';
import type { Database, Json } from '@/types/database';

import { McpDataError } from './tool-data';

type Client = SupabaseClient<Database>;

/** 書き込めなかった（何も変更していない）ときに，そのまま返す文言か，理由と今の値などのデータ */
export type WriteRejection = { ok: false; message: string; data?: unknown };

/** 書き込みの結果 */
export type WriteOutcome<T> = { ok: true; data: T } | WriteRejection;

/** 認可で断られたとき（DB 関数 mcp_authorize_write の理由）の文言 */
const DENIED_MESSAGES = {
  session_revoked: MCP_MESSAGES.sessionRevoked,
  write_not_allowed: MCP_MESSAGES.writeNotAllowed,
  org_not_found: MCP_MESSAGES.orgNotFound,
  role_forbidden: MCP_MESSAGES.writeRoleForbidden,
} as const;

/** 認可で断られたときの DB 関数の戻り値 */
export const deniedSchema = z.object({
  status: z.enum(['session_revoked', 'write_not_allowed', 'org_not_found', 'role_forbidden']),
});

const matchSchema = z.object({
  match_id: z.string(),
  date: z.string(),
  match_no: z.number(),
  player1: z.object({ id: z.string(), name: z.string() }),
  player2: z.object({ id: z.string(), name: z.string() }),
  winner_id: z.string().nullable(),
  card_diff: z.number().nullable(),
  note: z.string(),
  is_locked: z.boolean(),
});

/** 記録した対戦．changed は値が変わったか，previous は記録する前の値 */
const recordedMatchSchema = matchSchema.extend({
  changed: z.boolean(),
  previous: matchSchema.pick({ winner_id: true, card_diff: true, note: true }),
});

const recordResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    results: z.array(recordedMatchSchema),
  }),
  z.object({
    status: z.literal('rejected'),
    problems: z.array(
      z.object({
        match_id: z.string().nullable(),
        reason: z.enum([
          'not_found',
          'duplicate',
          'locked',
          'winner_not_in_match',
          'card_diff_invalid',
          'note_invalid',
          'needs_confirmation',
          'changed_since_confirmation',
        ]),
        current: matchSchema.optional(),
      }),
    ),
  }),
  z.object({ status: z.literal('invalid_input') }),
  deniedSchema,
]);

const playerSchema = z.object({
  id: z.string(),
  name: z.string(),
  name_kana: z.string(),
  rank: z.string(),
  grade: z.string().nullable(),
  is_guest: z.boolean(),
  guest_org_name: z.string().nullable(),
  is_active: z.boolean(),
});

const invalidPlayerSchema = z.object({
  status: z.literal('invalid_input'),
  problems: z.array(
    z.object({
      field: z.string(),
      reason: z.string(),
      available_grades: z.array(z.string()).optional(),
    }),
  ),
});

const createPlayerResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), player: playerSchema }),
  z.object({ status: z.literal('same_name_exists'), players: z.array(playerSchema) }),
  invalidPlayerSchema,
  deniedSchema,
]);

const updatePlayerResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    changed: z.boolean(),
    previous: playerSchema,
    player: playerSchema,
  }),
  z.object({ status: z.literal('player_not_found') }),
  invalidPlayerSchema,
  deniedSchema,
]);

/** 選手（list_players と同じ項目） */
export type WrittenPlayer = z.infer<typeof playerSchema>;

/** 記録した対戦（保存した内容と，記録する前の値） */
export type RecordedMatch = z.infer<typeof recordedMatchSchema>;

/** 記録する結果 1 件（キーが無い card_diff・note は今の値を変えない） */
export type MatchResultInput = {
  match_id: string;
  winner_id: string;
  card_diff?: number | null;
  note?: string;
  /** 上書きを確かめたときに利用者に見せた，今の値 */
  overwrite_from?: { winner_id: string | null; card_diff: number | null; note: string };
};

/** 選手の入力（編集では指定したキーだけを変える．grade は区分の名前） */
export type PlayerInput = {
  name?: string;
  name_kana?: string;
  rank?: string;
  grade?: string | null;
  is_guest?: boolean;
  guest_org_name?: string | null;
  is_active?: boolean;
};

/** undefined のキーを除いて jsonb の引数にする（DB 関数はキーの有無で「変えない」を見分ける） */
function toJsonArg(value: unknown): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

/** 認可で断られた理由を，AI に返す文言にする */
export function denied(status: keyof typeof DENIED_MESSAGES): WriteRejection {
  return { ok: false, message: DENIED_MESSAGES[status] };
}

function invalidPlayer(problems: z.infer<typeof invalidPlayerSchema>['problems']): WriteRejection {
  if (problems.length === 0) return { ok: false, message: MCP_MESSAGES.noPlayerChanges };
  return {
    ok: false,
    message: '入力に誤りがあるため，保存していません。',
    data: {
      problems: problems.map((p) => ({
        ...p,
        message: MCP_PLAYER_PROBLEM_MESSAGES[`${p.field}.${p.reason}`] ?? MCP_MESSAGES.unexpectedError,
      })),
    },
  };
}

/**
 * 対戦結果をまとめて記録する（record_match_results）。
 * 認可・検証・上書きの確認はすべて DB 関数の中で行う（REST API から直接呼ばれても同じ結果になるように）。
 * 1 件でも書けないものがあれば，1 件も書かない
 */
export async function recordMatchResults(
  supabase: Client,
  orgId: string,
  results: MatchResultInput[],
): Promise<WriteOutcome<{ results: RecordedMatch[] }>> {
  const { data, error } = await supabase.rpc('mcp_record_match_results', {
    p_org_id: orgId,
    p_results: toJsonArg(results),
  });
  if (error) throw new McpDataError('record_match_results', error);
  const result = recordResultSchema.parse(data);

  switch (result.status) {
    case 'ok':
      return { ok: true, data: { results: result.results } };
    case 'rejected':
      return {
        ok: false,
        message: '記録できない対戦があるため，1 件も保存していません。',
        data: {
          problems: result.problems.map((p) => ({ ...p, message: MCP_RESULT_PROBLEM_MESSAGES[p.reason] })),
        },
      };
    case 'invalid_input':
      return { ok: false, message: MCP_MESSAGES.invalidResults };
    default:
      return denied(result.status);
  }
}

/** 選手を登録する（create_player）。同じ名前の選手がいれば，allowSameName でない限り登録しない */
export async function createPlayer(
  supabase: Client,
  orgId: string,
  player: PlayerInput,
  allowSameName: boolean,
): Promise<WriteOutcome<{ player: WrittenPlayer }>> {
  const { data, error } = await supabase.rpc('mcp_create_player', {
    p_org_id: orgId,
    p_player: toJsonArg(player),
    p_allow_same_name: allowSameName,
  });
  if (error) throw new McpDataError('create_player', error);
  const result = createPlayerResultSchema.parse(data);

  switch (result.status) {
    case 'ok':
      return { ok: true, data: { player: result.player } };
    case 'same_name_exists':
      return {
        ok: false,
        message:
          '同じ名前の選手がいるため，登録していません。今いる選手を利用者に見せ，別の人として登録してよいと確かめられたときだけ，allow_same_name: true を付けて呼び直してください。',
        data: { same_name_players: result.players },
      };
    case 'invalid_input':
      return invalidPlayer(result.problems);
    default:
      return denied(result.status);
  }
}

/** 選手を編集する（update_player）。changes にある項目だけを変える */
export async function updatePlayer(
  supabase: Client,
  orgId: string,
  playerId: string,
  changes: PlayerInput,
): Promise<WriteOutcome<{ changed: boolean; previous: WrittenPlayer; player: WrittenPlayer }>> {
  const { data, error } = await supabase.rpc('mcp_update_player', {
    p_org_id: orgId,
    p_player_id: playerId,
    p_changes: toJsonArg(changes),
  });
  if (error) throw new McpDataError('update_player', error);
  const result = updatePlayerResultSchema.parse(data);

  switch (result.status) {
    case 'ok':
      return {
        ok: true,
        data: { changed: result.changed, previous: result.previous, player: result.player },
      };
    case 'player_not_found':
      return { ok: false, message: MCP_MESSAGES.playerNotFound };
    case 'invalid_input':
      return invalidPlayer(result.problems);
    default:
      return denied(result.status);
  }
}

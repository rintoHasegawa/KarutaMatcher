import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

import {
  MCP_DEFAULT_PAGE_SIZE,
  MCP_MAX_PAGE_SIZE,
  MCP_MESSAGES,
  MCP_UNTRUSTED_DATA_NOTICE,
} from '@/constants/mcp';
import { isValidDateKey } from '@/utils/attendance-choice';

import { getMatchDraft } from './draft-data';
import { toolData, toolError } from './result';
import type { createMcpSupabaseClient } from './supabase';
import {
  getMatchHistory,
  getNextMatchNumber,
  getStatistics,
  isOrgPlayer,
  listOrganizations,
  listPlayers,
} from './tool-data';
import { orgIdSchema, runOrgTool, runTool } from './tool-runner';

const READ_ONLY_ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

const pageSchema = {
  limit: z
    .number()
    .int()
    .min(1)
    .max(MCP_MAX_PAGE_SIZE)
    .default(MCP_DEFAULT_PAGE_SIZE)
    .describe(`1 回に返す件数（1〜${MCP_MAX_PAGE_SIZE}．既定 ${MCP_DEFAULT_PAGE_SIZE}）`),
  offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe('先頭から飛ばす件数．結果の next_offset を渡すと続きを取得できる'),
};
const statusSchema = z
  .enum(['active', 'inactive', 'all'])
  .describe('選手の状態（active: アクティブのみ，inactive: 非アクティブのみ，all: すべて）');
const dateFromSchema = z.string().optional().describe('期間の開始日（YYYY-MM-DD．日本時間．含む）');
const dateToSchema = z.string().optional().describe('期間の終了日（YYYY-MM-DD．日本時間．含む）');
const playerIdSchema = z.string().optional().describe('選手の ID（list_players で取得する UUID）');

/** 期間の指定を確かめる（不正ならエラーの文言） */
function validateDateRange(dateFrom?: string, dateTo?: string): string | null {
  if ((dateFrom && !isValidDateKey(dateFrom)) || (dateTo && !isValidDateKey(dateTo))) return MCP_MESSAGES.invalidDate;
  if (dateFrom && dateTo && dateFrom > dateTo) return MCP_MESSAGES.invalidDateRange;
  return null;
}

/**
 * 期間と選手 ID の絞り込みを確かめる（不正ならエラーの文言）。
 * 期間を先に確かめ，正しいときだけ選手がこの会にいるかを DB で確かめる
 */
async function validateFilters(
  supabase: ReturnType<typeof createMcpSupabaseClient>,
  orgId: string,
  dateFrom?: string,
  dateTo?: string,
  playerId?: string,
): Promise<string | null> {
  const rangeError = validateDateRange(dateFrom, dateTo);
  if (rangeError) return rangeError;
  if (playerId && !(await isOrgPlayer(supabase, orgId, playerId))) return MCP_MESSAGES.playerNotFound;
  return null;
}

/**
 * 読み取り系のツール（段階 2）を登録する。
 * 読み取りは全ロール（admin / master / editor / viewer）に許す（既存の API と同じ）
 */
export function registerReadTools(server: McpServer): void {
  server.registerTool(
    'list_organizations',
    {
      title: '所属するかるた会の一覧',
      description:
        '自分が所属するかるた会の ID・名前・自分の権限（admin / master / editor / viewer）を返す。' +
        `他のツールに渡すかるた会の ID はここで調べる。${MCP_UNTRUSTED_DATA_NOTICE}`,
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (_args, ctx) =>
      runTool('list_organizations', ctx, null, async (supabase, userId) =>
        toolData('所属するかるた会の一覧です。', await listOrganizations(supabase, userId)),
      ),
  );

  server.registerTool(
    'list_players',
    {
      title: '選手の一覧',
      description:
        'かるた会の選手（名前・ふりがな・級・区分・ゲストかどうか・アクティブかどうか）をふりがな順で返す。' +
        '削除済みの選手は含まない。検索語は名前・ふりがな（ローマ字可）に部分一致する。' +
        `件数が多いときは next_offset を offset に渡して続きを取得する。${MCP_UNTRUSTED_DATA_NOTICE}`,
      inputSchema: z.object({
        org_id: orgIdSchema,
        status: statusSchema.default('active'),
        search: z.string().max(100).optional().describe('名前・ふりがなの検索語'),
        ...pageSchema,
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ org_id, status, search, limit, offset }, ctx) =>
      runOrgTool('list_players', ctx, org_id, async (supabase) =>
        toolData(
          '選手の一覧です。',
          await listPlayers(supabase, org_id, { status, search, limit, offset }),
        ),
      ),
  );

  server.registerTool(
    'get_match_history',
    {
      title: '対戦履歴',
      description:
        'かるた会の対戦履歴（日付・試合番号・対戦した 2 人・勝者・枚数差・備考・団体戦かどうか・編集から保護されているか・その試合の休みの選手）を' +
        '新しい順に返す。勝者が null の対戦は結果が未記録。結果を記録するときは id を record_match_results に渡す。期間・選手で絞り込める。' +
        `件数が多いときは next_offset を offset に渡して続きを取得する。${MCP_UNTRUSTED_DATA_NOTICE}`,
      inputSchema: z.object({
        org_id: orgIdSchema,
        date_from: dateFromSchema,
        date_to: dateToSchema,
        player_id: playerIdSchema,
        ...pageSchema,
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ org_id, date_from, date_to, player_id, limit, offset }, ctx) =>
      runOrgTool('get_match_history', ctx, org_id, async (supabase) => {
        const filterError = await validateFilters(supabase, org_id, date_from, date_to, player_id);
        if (filterError) return toolError(filterError);
        return toolData(
          '対戦履歴です（新しい順）。',
          await getMatchHistory(supabase, org_id, {
            dateFrom: date_from,
            dateTo: date_to,
            playerId: player_id,
            limit,
            offset,
          }),
        );
      }),
  );

  server.registerTool(
    'get_statistics',
    {
      title: '選手の成績',
      description:
        '選手ごとの成績（対戦数・勝ち・負け・結果未記録の数・勝率）を対戦数の多い順に返す（アプリの統計画面と同じ計算）。' +
        '勝敗・勝率は結果が記録済みの対戦だけで数える。player_id を指定すると，その選手の直接対決（相手ごとの勝敗）と' +
        `対戦時の相手の級ごとの勝率も返す。${MCP_UNTRUSTED_DATA_NOTICE}`,
      inputSchema: z.object({
        org_id: orgIdSchema,
        date_from: dateFromSchema,
        date_to: dateToSchema,
        player_id: playerIdSchema,
        status: statusSchema.default('all'),
        ...pageSchema,
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ org_id, date_from, date_to, player_id, status, limit, offset }, ctx) =>
      runOrgTool('get_statistics', ctx, org_id, async (supabase) => {
        const filterError = await validateFilters(supabase, org_id, date_from, date_to, player_id);
        if (filterError) return toolError(filterError);
        return toolData(
          player_id
            ? '選手の成績です（期間内に対戦が無い・状態の絞り込みに合わないときは player が null）。'
            : '選手ごとの成績です（対戦数の多い順）。',
          await getStatistics(supabase, org_id, {
            dateFrom: date_from,
            dateTo: date_to,
            playerId: player_id,
            status,
            limit,
            offset,
          }),
        );
      }),
  );

  server.registerTool(
    'get_next_match_number',
    {
      title: '次の試合番号',
      description:
        '指定した日の次の試合番号（その日の最後の試合番号 + 1．その日の対戦が無ければ 1）を返す。' +
        `${MCP_UNTRUSTED_DATA_NOTICE}`,
      inputSchema: z.object({
        org_id: orgIdSchema,
        date: z.string().describe('日付（YYYY-MM-DD．日本時間）'),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ org_id, date }, ctx) =>
      runOrgTool('get_next_match_number', ctx, org_id, async (supabase) => {
        if (!isValidDateKey(date)) return toolError(MCP_MESSAGES.invalidDate);
        return toolData('次の試合番号です。', await getNextMatchNumber(supabase, org_id, date));
      }),
  );

  server.registerTool(
    'get_match_draft',
    {
      title: '対戦決定の下書き',
      description:
        'かるた会の「対戦決定」の下書き（まだ保存していない，決めている途中の対戦の組み合わせ）を返す。下書きはかるた会ごとに 1 つで，画面と共有している。' +
        '参加者・組（locked は固定，note は連続対戦の印，team_match は団体戦のチーム名）・休み・対戦希望・組にも休みにも入っていない選手（unmatched_players）・更新日時を返す。' +
        '前の日の下書きは画面と同じく空として返す（日付をまたいで続けているときを除く）。保存済みの対戦は get_match_history で調べる。' +
        `${MCP_UNTRUSTED_DATA_NOTICE}`,
      inputSchema: z.object({ org_id: orgIdSchema }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ org_id }, ctx) =>
      runOrgTool('get_match_draft', ctx, org_id, async (supabase) => {
        const result = await getMatchDraft(supabase, org_id);
        return result.ok
          ? toolData('「対戦決定」の下書きです（まだ対戦としては保存されていません）。', result.data)
          : toolError(result.message);
      }),
  );
}

import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { MATCH_PREFERENCE_LABELS, MAX_CARD_DIFF } from '@/constants/match';
import { MATCH_DRAFT_MAX_PAIRS, MATCH_DRAFT_MAX_PARTICIPANTS } from '@/constants/match-draft';
import {
  MCP_DRAFT_MESSAGES,
  MCP_MAX_RESULTS_PER_CALL,
  MCP_MESSAGES,
  MCP_NOTE_MAX_LENGTH,
  MCP_UNDO_NOTICE,
  MCP_UNTRUSTED_DATA_NOTICE,
  MCP_WRITE_NOTICE,
} from '@/constants/mcp';
import {
  GUEST_ORG_NAME_MAX_LENGTH,
  PLAYER_NAME_KANA_MAX_LENGTH,
  PLAYER_NAME_MAX_LENGTH,
} from '@/constants/player';
import { RANKS } from '@/constants/rank';
import type { MatchPreference } from '@/features/match-decision/utils/types';
import { isUuid } from '@/utils/uuid';

import { createMatchDraft } from './draft-data';
import { toolData, toolError, toolRejection } from './result';
import { orgIdSchema, runOrgTool } from './tool-runner';
import { createPlayer, recordMatchResults, updatePlayer, type WriteOutcome } from './write-data';

/** 今ある値を書き換えうるツール（結果の記録・選手の編集・組み合わせの下書き） */
const OVERWRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};
/** 足すだけのツール（選手の登録）．もう一度呼ぶと，もう 1 人登録されうる */
const CREATE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

const cardDiffSchema = z.number().int().min(0).max(MAX_CARD_DIFF).nullable();

const matchResultSchema = z.object({
  match_id: z.guid().describe('対戦の ID（get_match_history の id）'),
  winner_id: z.string().describe('勝った選手の ID（その対戦の player1 か player2 の id）'),
  card_diff: cardDiffSchema
    .optional()
    .describe(`枚数差（0〜${MAX_CARD_DIFF}．null は未記録にする）．省略すると今の値を変えない．分からないときは推測せず省略する`),
  note: z
    .string()
    .max(MCP_NOTE_MAX_LENGTH)
    .optional()
    .describe(`備考（${MCP_NOTE_MAX_LENGTH} 文字まで）．省略すると今の値を変えない`),
  overwrite_from: z
    .object({
      winner_id: z.string().nullable(),
      card_diff: z.number().nullable(),
      note: z.string(),
    })
    .optional()
    .describe(
      '記録済みの結果を上書きするときだけ指定する。最初は必ず省略し，止まって返ってきた current（今の値）を利用者に見せて' +
        '上書きしてよいと確かめた後に，その値をそのまま入れる',
    ),
});

// 長さ・必須・ひらがな等の誤りは，日本語の説明を付けて DB 関数から返す（ここでは型だけを確かめる）
const playerFields = {
  name: z.string().describe(`名前（${PLAYER_NAME_MAX_LENGTH} 文字まで）`),
  name_kana: z
    .string()
    .describe(`よみ（ひらがな．${PLAYER_NAME_KANA_MAX_LENGTH} 文字まで．カタカナはひらがなに直して保存する）`),
  rank: z.enum(RANKS).describe('級（A がいちばん上，F がいちばん下）'),
  grade: z
    .string()
    .nullable()
    .describe('区分の名前（例: 大学生．null は未設定）．この会に無い名前を指定すると，選べる区分の一覧が返る'),
  is_guest: z.boolean().describe('ゲスト（他のかるた会から来た選手）か'),
  guest_org_name: z
    .string()
    .nullable()
    .describe(`ゲストの所属かるた会名（${GUEST_ORG_NAME_MAX_LENGTH} 文字まで．ゲストのときだけ指定できる）`),
  is_active: z.boolean().describe('アクティブ（今も練習に来ている）か'),
};

const PREFERENCES = Object.keys(MATCH_PREFERENCE_LABELS) as [MatchPreference, ...MatchPreference[]];

const draftFields = {
  participant_ids: z
    .array(z.string())
    .max(MATCH_DRAFT_MAX_PARTICIPANTS)
    .optional()
    .describe(
      '参加者の選手の ID（list_players で調べる．休みにする選手も含める）．省略すると今の下書きの参加者' +
        '（前の試合を保存した後なら，その参加者）で組む．出欠の回答は使わない',
    ),
  pairs: z
    .array(
      z.object({
        player1_id: z.string().describe('選手の ID'),
        player2_id: z.string().describe('対戦相手の選手の ID'),
      }),
    )
    .max(MATCH_DRAFT_MAX_PAIRS)
    .optional()
    .describe('必ず組む 2 人（画面の「固定」になる）．残りの参加者はアプリが決める．全員分を指定すると，そのとおりの組み合わせにする（固定はしない）'),
  rest_player_id: z
    .string()
    .optional()
    .describe('休みにする選手の ID．参加者が奇数のときだけ指定できる．省略するとアプリが決める'),
  preferences: z
    .array(
      z.object({
        player_id: z.string().describe('選手の ID'),
        preference: z
          .enum(PREFERENCES)
          .describe(PREFERENCES.map((key) => `${key}: ${MATCH_PREFERENCE_LABELS[key]}`).join('，')),
      }),
    )
    .max(MATCH_DRAFT_MAX_PARTICIPANTS)
    .optional()
    .describe('選手の対戦希望．省略すると今の下書きの希望を引き継ぐ．指定するとすべて置き換わる（空の配列なら希望なし）'),
  replace_version: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      '決めかけの組か休みがある下書きを置き換えるときだけ指定する。最初は必ず省略し，止まって返ってきた current（今の下書き）を利用者に見せて' +
        '置き換えてよいと確かめた後に，current の version をそのまま入れる',
    ),
};

/** 書き込みの結果をツールの結果にする（保存したら内容と元に戻す方法を，止めたら理由と今の値を返す） */
function toToolResult<T>(outcome: WriteOutcome<T>, summary: (data: T) => string): CallToolResult {
  if (outcome.ok) return toolData(summary(outcome.data), outcome.data);
  return outcome.data === undefined ? toolError(outcome.message) : toolRejection(outcome.message, outcome.data);
}

/**
 * 書き込み系のツール（段階 3）を登録する。
 * 連携ごとの書き込みの許可・編集の権限・入力の検証は DB 関数の中で確かめる（write-data.ts）。
 * 許可が無くても登録しておき，呼ばれたら許可の方法を返す（AI が「できない」ではなく許可の手順を案内できるように）
 */
export function registerWriteTools(server: McpServer): void {
  server.registerTool(
    'record_match_results',
    {
      title: '対戦結果の記録',
      description:
        `対戦の結果（勝者・枚数差・備考）を記録する（1 回に ${MCP_MAX_RESULTS_PER_CALL} 件まで）。対戦の ID は get_match_history で調べる。` +
        '1 件でも記録できないものがあれば，1 件も保存しない。既に結果がある対戦は保存せずに今の値を返すので，' +
        '利用者に見せて上書きしてよいと確かめてから，overwrite_from を付けて呼び直す。' +
        `編集から保護されている対戦には記録できない。${MCP_WRITE_NOTICE}${MCP_UNTRUSTED_DATA_NOTICE}`,
      inputSchema: z.object({
        org_id: orgIdSchema,
        results: z.array(matchResultSchema).min(1).max(MCP_MAX_RESULTS_PER_CALL),
      }),
      annotations: OVERWRITE_ANNOTATIONS,
    },
    async ({ org_id, results }, ctx) =>
      runOrgTool(
        'record_match_results',
        ctx,
        org_id,
        async (supabase) =>
          toToolResult(await recordMatchResults(supabase, org_id, results), (data) =>
            data.results.some((r) => r.changed)
              ? `対戦結果を保存しました。保存した内容（previous は保存する前の値）を利用者に伝えてください。${MCP_UNDO_NOTICE}`
              : '既に同じ内容が記録されているため，何も変更していません。',
          ),
        MCP_MESSAGES.writeFailed,
      ),
  );

  server.registerTool(
    'create_player',
    {
      title: '選手の登録',
      description:
        'かるた会に選手を 1 人登録する。名前・よみ・級は必須で，分からないときは推測せずに利用者に聞く。' +
        '同じ名前の選手がいれば登録せずにその選手を返すので，利用者に見せて別の人だと確かめてから allow_same_name を付けて呼び直す。' +
        `${MCP_WRITE_NOTICE}${MCP_UNTRUSTED_DATA_NOTICE}`,
      inputSchema: z.object({
        org_id: orgIdSchema,
        name: playerFields.name,
        name_kana: playerFields.name_kana,
        rank: playerFields.rank,
        grade: playerFields.grade.optional(),
        is_guest: playerFields.is_guest.optional(),
        guest_org_name: playerFields.guest_org_name.optional(),
        is_active: playerFields.is_active.optional(),
        allow_same_name: z
          .boolean()
          .default(false)
          .describe('同じ名前の選手がいても登録するか．利用者に別の人だと確かめたときだけ true にする'),
      }),
      annotations: CREATE_ANNOTATIONS,
    },
    async ({ org_id, allow_same_name, ...player }, ctx) =>
      runOrgTool(
        'create_player',
        ctx,
        org_id,
        async (supabase) =>
          toToolResult(
            await createPlayer(supabase, org_id, player, allow_same_name),
            () => `選手を登録しました。登録した内容を利用者に伝えてください。${MCP_UNDO_NOTICE}`,
          ),
        MCP_MESSAGES.writeFailed,
      ),
  );

  server.registerTool(
    'update_player',
    {
      title: '選手の編集',
      description:
        '選手の情報を編集する。指定した項目だけを変え，省略した項目は変えない。選手の ID は list_players で調べ，' +
        '同じ名前や似た名前の選手がいるときは，どの選手かを利用者に確かめる。ゲストでなくすと所属かるた会名は消え，' +
        'ゲストにすると，その選手とメンバー（アプリの利用者）の対応が外れる（変更履歴からは戻せない）。選手の削除はできない。' +
        `${MCP_WRITE_NOTICE}${MCP_UNTRUSTED_DATA_NOTICE}`,
      inputSchema: z.object({
        org_id: orgIdSchema,
        player_id: z.string().describe('選手の ID（list_players で取得する UUID）'),
        name: playerFields.name.optional(),
        name_kana: playerFields.name_kana.optional(),
        rank: playerFields.rank.optional(),
        grade: playerFields.grade.optional(),
        is_guest: playerFields.is_guest.optional(),
        guest_org_name: playerFields.guest_org_name.optional(),
        is_active: playerFields.is_active.optional(),
      }),
      annotations: OVERWRITE_ANNOTATIONS,
    },
    async ({ org_id, player_id, ...changes }, ctx) =>
      runOrgTool(
        'update_player',
        ctx,
        org_id,
        async (supabase) => {
          // UUID の形でない ID は DB に渡すとエラーになるため，見つからない選手として扱う
          if (!isUuid(player_id)) return toolError(MCP_MESSAGES.playerNotFound);
          return toToolResult(await updatePlayer(supabase, org_id, player_id, changes), (data) =>
            data.changed
              ? `選手を編集しました。変更前（previous）と変更後（player）の違いを利用者に伝えてください。${MCP_UNDO_NOTICE}`
              : '既に同じ内容のため，何も変更していません。',
          );
        },
        MCP_MESSAGES.writeFailed,
      ),
  );

  server.registerTool(
    'create_match_draft',
    {
      title: '対戦の組み合わせの下書き',
      description:
        '対戦の組み合わせを決めて，かるた会の「対戦決定」の下書きに入れる。画面の「対戦を決める」と同じ計算（過去の対戦・級の差・休みの回数・対戦希望）で決め，' +
        '組・休み・対戦希望は指定もできる。組み合わせを自分で考えて全員分を指定するのは，利用者にそう頼まれたときだけにする。' +
        '入れるのは下書きまでで，対戦としての確定・保存は利用者が画面の「対戦決定」で行う。' +
        '下書きはかるた会で 1 つだけで，決めかけの組か休みがあれば入れずに今の下書きを返すので，利用者に見せて置き換えてよいと確かめてから，replace_version を付けて呼び直す。' +
        '下書きは変更履歴に残らず，置き換えると元に戻せない（団体戦も解除される）。' +
        `${MCP_WRITE_NOTICE}${MCP_UNTRUSTED_DATA_NOTICE}`,
      inputSchema: z.object({ org_id: orgIdSchema, ...draftFields }),
      // もう一度呼ぶと別の組み合わせになりうる
      annotations: { ...OVERWRITE_ANNOTATIONS, idempotentHint: false },
    },
    async ({ org_id, ...input }, ctx) =>
      runOrgTool(
        'create_match_draft',
        ctx,
        org_id,
        async (supabase) =>
          toToolResult(await createMatchDraft(supabase, org_id, input), () => MCP_DRAFT_MESSAGES.created),
        MCP_DRAFT_MESSAGES.saveFailed,
      ),
  );
}

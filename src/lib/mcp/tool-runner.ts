import type { CallToolResult, ServerContext } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { MCP_MESSAGES } from '@/constants/mcp';
import { isUuid } from '@/utils/uuid';

import { toolError } from './result';
import { createMcpSupabaseClient } from './supabase';
import { McpDataError, resolveOrgRole } from './tool-data';
import type { McpAuthExtra } from './verify-token';

/** かるた会 ID の引数（全ツール共通） */
export const orgIdSchema = z.string().describe('かるた会の ID（list_organizations で取得する UUID）');

/** 検証済みトークンのユーザー情報（withMcpAuth を通っているので必ずある） */
function authOf(ctx: ServerContext): { token: string; userId: string } | null {
  const auth = ctx.http?.authInfo;
  const userId = (auth?.extra as McpAuthExtra | undefined)?.userId;
  if (!auth || !userId) return null;
  return { token: auth.token, userId };
}

type ToolRun = (
  supabase: ReturnType<typeof createMcpSupabaseClient>,
  userId: string,
) => Promise<CallToolResult>;

/**
 * ツールの共通処理: ユーザー本人の Supabase クライアントを作り，ログを残し，想定外のエラーを定型文にする。
 * ログに残すのはツール名・ユーザー ID・かるた会 ID・成否・所要時間だけ（自由文の引数やトークンは残さない．TECH_01「ログ」）
 * @param errorMessage - 想定外のエラーのときに返す定型文
 */
export async function runTool(
  name: string,
  ctx: ServerContext,
  orgId: string | null,
  run: ToolRun,
  errorMessage: string = MCP_MESSAGES.unexpectedError,
): Promise<CallToolResult> {
  const started = Date.now();
  const auth = authOf(ctx);
  if (!auth) return toolError(MCP_MESSAGES.unexpectedError);

  let result: CallToolResult;
  try {
    const supabase = createMcpSupabaseClient(auth.token);
    result = await run(supabase, auth.userId);
  } catch (error) {
    // DB のエラー文（制約名・テーブル名等）は返さない．サーバーログには文脈とエラーを出す（トークンは含まない）
    if (error instanceof McpDataError) {
      // details（「Failing row contains (...)」等）には選手名・備考が入りうるため，code と message だけにする
      const { code, message } = error.cause;
      console.error('MCP tool data error:', error.context, { code, message });
    } else {
      console.error('MCP tool unexpected error:', name, error);
    }
    result = toolError(errorMessage);
  }

  console.info(
    JSON.stringify({
      event: 'mcp_tool_call',
      tool: name,
      user_id: auth.userId,
      // 形の不正な ID（自由文になりうる）は残さない
      org_id: isUuid(orgId) ? orgId : null,
      ok: !result.isError,
      duration_ms: Date.now() - started,
    }),
  );
  return result;
}

/**
 * かるた会の所属を確かめてからツールを実行する（所属していなければ「見つからない」）
 * @param errorMessage - 想定外のエラーのときに返す定型文（書き込みツールは，保存されたか分からないことを伝える文言にする）
 */
export function runOrgTool(name: string, ctx: ServerContext, orgId: string, run: ToolRun, errorMessage?: string) {
  return runTool(
    name,
    ctx,
    orgId,
    async (supabase, userId) => {
      const role = await resolveOrgRole(supabase, userId, orgId);
      if (!role) return toolError(MCP_MESSAGES.orgNotFound);
      return run(supabase, userId);
    },
    errorMessage,
  );
}

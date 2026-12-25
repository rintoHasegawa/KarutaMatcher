import { bearerAuthChallengeResponse, OAuthError, OAuthErrorCode, type AuthInfo } from '@modelcontextprotocol/server';
import { z } from 'zod';

import {
  MCP_INVALID_REQUEST_ERROR_CODE,
  MCP_MESSAGES,
  MCP_REJECTION_ERROR_CODE,
  mcpRateLimitMessage,
} from '@/constants/mcp';

import { createMcpSupabaseClient } from './supabase';
import type { McpAuthExtra } from './verify-token';

/** DB 関数 register_mcp_call の戻り値 */
const callResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok') }),
  z.object({ status: z.literal('session_revoked') }),
  z.object({
    status: z.literal('rate_limited'),
    scope: z.enum(['minute', 'day']),
    limit: z.number().int().positive(),
    retry_after: z.number().int().positive(),
  }),
]);

/** ツールを実行せずに返す応答（JSON-RPC のエラー．特定のリクエストに対応しないため id は null） */
function rejection(
  status: number,
  message: string,
  { headers = {}, code = MCP_REJECTION_ERROR_CODE }: { headers?: Record<string, string>; code?: number } = {},
): Response {
  return Response.json({ jsonrpc: '2.0', error: { code, message }, id: null }, { status, headers });
}

/** 断った理由を残す（トークンは出さない．TECH_01「ログ」） */
function logRejection(auth: AuthInfo, reason: string): void {
  const userId = (auth.extra as McpAuthExtra | undefined)?.userId ?? null;
  console.info(JSON.stringify({ event: 'mcp_request_rejected', reason, user_id: userId }));
}

/**
 * 複数の呼び出しを 1 つの配列にまとめたリクエスト（JSON-RPC のバッチ）を断る（400）。
 * 回数は HTTP リクエストごとに数えるため，通すと 1 回分で多数のツールを実行できてしまう。
 * 要素が 1 件・0 件の配列も断る。JSON として読めない本文は断らず，後の処理（SDK）の応答に任せる。
 *
 * @param request - 本文をまだ読んでいないリクエスト（複製して読むので，後の処理もそのまま読める）
 * @param auth - verifyMcpAccessToken で検証済みのトークン情報
 * @returns 配列でなければ null，配列ならそのまま返す応答
 */
export async function rejectMcpBatch(request: Request, auth: AuthInfo): Promise<Response | null> {
  if (request.method !== 'POST') return null;
  const body: unknown = await request
    .clone()
    .json()
    .catch(() => null);
  if (!Array.isArray(body)) return null;

  logRejection(auth, 'batch');
  return rejection(400, MCP_MESSAGES.batchNotSupported, { code: MCP_INVALID_REQUEST_ERROR_CODE });
}

/**
 * MCP のリクエストを通してよいかを，DB 関数 register_mcp_call を 1 回呼んで確かめる（呼び出しも 1 回数える）。
 *
 * - 連携が解除されている（トークンのセッションが無い）: 401。不正なトークンと同じ応答にする
 * - 利用者ごとの回数の上限に達している: 429 と Retry-After
 * - 確かめられなかった（DB のエラー等）: 503。解除済みのトークンを通さないため，通さない側に倒す
 *
 * @param auth - verifyMcpAccessToken で検証済みのトークン情報
 * @param resourceMetadataUrl - 401 の WWW-Authenticate で案内する保護リソースのメタデータの URL
 * @returns 通してよければ null，断るときはそのまま返す応答
 */
export async function rejectMcpCall(auth: AuthInfo, resourceMetadataUrl: string): Promise<Response | null> {
  const { data, error } = await createMcpSupabaseClient(auth.token).rpc('register_mcp_call');
  const parsed = callResultSchema.safeParse(data);
  if (error || !parsed.success) {
    console.error('MCP call check failed:', error ?? 'unexpected result');
    return rejection(503, MCP_MESSAGES.callCheckFailed);
  }

  const result = parsed.data;
  switch (result.status) {
    case 'ok':
      return null;
    case 'session_revoked':
      logRejection(auth, result.status);
      return bearerAuthChallengeResponse(new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid token'), {
        resourceMetadataUrl,
      });
    case 'rate_limited':
      logRejection(auth, `${result.status}_${result.scope}`);
      return rejection(429, mcpRateLimitMessage(result.scope, result.limit, result.retry_after), {
        headers: { 'Retry-After': String(result.retry_after) },
      });
  }
}

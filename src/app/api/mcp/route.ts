import { createMcpHandler, withMcpAuth } from 'mcp-handler';
import type { NextRequest } from 'next/server';

import {
  MCP_PROTECTED_RESOURCE_METADATA_PATH,
  MCP_SERVER_INFO,
  MCP_SERVER_INSTRUCTIONS,
} from '@/constants/mcp';
import { isMcpEnabled } from '@/lib/mcp/config';
import { registerReadTools } from '@/lib/mcp/tools';
import { verifyMcpAccessToken } from '@/lib/mcp/verify-token';

// 有効・無効を環境変数でリクエスト時に決めるため，静的化しない
export const dynamic = 'force-dynamic';

// ステートレスの Streamable HTTP（サーバーレスの関数でセッションを持てないため．TECH_01「全体構成」）。
// サーバーとツールの登録はインスタンスごとに 1 回だけ行い，認証はリクエストごとに行う
const mcpHandler = createMcpHandler(registerReadTools, {
  serverInfo: { ...MCP_SERVER_INFO },
  instructions: MCP_SERVER_INSTRUCTIONS,
  // Vercel 向けの OpenTelemetry は使わない（Netlify で動かすため）
  telemetry: false,
});

/**
 * MCP サーバー（AI 連携 段階 2．読み取り系のツールのみ）。
 * Cookie ではなく Bearer トークン（Supabase Auth の OAuth 2.1 サーバーが発行したもの）で認証する。
 * トークンが無い・不正なら 401 と，保護リソースのメタデータの URL（resource_metadata）を返す。
 * 環境変数 MCP_ENABLED が "true" でなければ 404（既定は無効）
 */
async function handle(request: NextRequest): Promise<Response> {
  if (!isMcpEnabled()) {
    return new Response(null, { status: 404 });
  }
  // resource_metadata のオリジンは X-Forwarded-* ではなくリクエストの URL から取る（config.ts の mcpResourceUrl と同じ方針）
  const authed = withMcpAuth(mcpHandler, verifyMcpAccessToken, {
    required: true,
    resourceUrl: request.nextUrl.origin,
    resourceMetadataPath: MCP_PROTECTED_RESOURCE_METADATA_PATH,
  });
  return authed(request);
}

export { handle as GET, handle as POST, handle as DELETE };

import { createMcpHandler, withMcpAuth } from 'mcp-handler';
import type { NextRequest } from 'next/server';

import {
  MCP_PROTECTED_RESOURCE_METADATA_PATH,
  MCP_SERVER_INFO,
  MCP_SERVER_INSTRUCTIONS,
} from '@/constants/mcp';
import { rejectMcpBatch, rejectMcpCall } from '@/lib/mcp/call-guard';
import { isMcpEnabled } from '@/lib/mcp/config';
import { registerReadTools } from '@/lib/mcp/tools';
import { verifyMcpAccessToken } from '@/lib/mcp/verify-token';
import { registerWriteTools } from '@/lib/mcp/write-tools';

// 有効・無効を環境変数でリクエスト時に決めるため，静的化しない
export const dynamic = 'force-dynamic';

// ステートレスの Streamable HTTP（サーバーレスの関数でセッションを持てないため．TECH_01「全体構成」）。
// サーバーとツールの登録はインスタンスごとに 1 回だけ行い，認証はリクエストごとに行う
const mcpHandler = createMcpHandler((server) => {
  registerReadTools(server);
  registerWriteTools(server);
}, {
  serverInfo: { ...MCP_SERVER_INFO },
  instructions: MCP_SERVER_INSTRUCTIONS,
  // Vercel 向けの OpenTelemetry は使わない（Netlify で動かすため）
  telemetry: false,
});

/**
 * MCP サーバー（AI 連携 段階 2・3．読み取り系と，結果の記録・選手の登録と編集・組み合わせの下書きのツール）。
 * Cookie ではなく Bearer トークン（Supabase Auth の OAuth 2.1 サーバーが発行したもの）で認証する。
 * トークンが無い・不正なら 401 と，保護リソースのメタデータの URL（resource_metadata）を返す。
 * 検証できたトークンでも，連携が解除されていれば 401，利用者ごとの回数の上限に達していれば 429 を返す
 * （ツールの呼び出しに限らず，1 リクエストを 1 回と数える．call-guard.ts）。
 * 複数の呼び出しをまとめた配列（JSON-RPC のバッチ）は，回数の制限をすり抜けられるため 400 で断る。
 * 書き込みツールは常に登録し，利用者が連携ごとに許可していなければ，書かずに許可の方法を返す（write-tools.ts）。
 * 環境変数 MCP_ENABLED が "true" でなければ 404（既定は無効）
 */
async function handle(request: NextRequest): Promise<Response> {
  if (!isMcpEnabled()) {
    return new Response(null, { status: 404 });
  }
  // resource_metadata のオリジンは X-Forwarded-* ではなくリクエストの URL から取る（config.ts の mcpResourceUrl と同じ方針）
  const { origin } = request.nextUrl;
  // 429・503 を返せるよう，トークンの検証（失敗はすべて 401 になる）ではなくその後で確かめる
  const guarded = async (req: Request): Promise<Response> => {
    // withMcpAuth（required）を通っているので auth は必ずある
    const auth = req.auth!;
    const rejected =
      (await rejectMcpBatch(req, auth)) ??
      (await rejectMcpCall(auth, `${origin}${MCP_PROTECTED_RESOURCE_METADATA_PATH}`));
    return rejected ?? mcpHandler(req);
  };
  const authed = withMcpAuth(guarded, verifyMcpAccessToken, {
    required: true,
    resourceUrl: origin,
    resourceMetadataPath: MCP_PROTECTED_RESOURCE_METADATA_PATH,
  });
  return authed(request);
}

export { handle as GET, handle as POST, handle as DELETE };

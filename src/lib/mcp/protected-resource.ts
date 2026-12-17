import { generateProtectedResourceMetadata, metadataCorsOptionsRequestHandler } from 'mcp-handler';
import type { NextRequest } from 'next/server';

import { isMcpEnabled, mcpResourceUrl, supabaseAuthIssuer } from './config';

/** 保護リソースのメタデータはブラウザで動く MCP クライアントからも読まれるため，CORS を許可する */
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

/**
 * 保護リソースのメタデータ（RFC 9728）を返す。
 * resource は MCP サーバーの URL（/api/mcp），authorization_servers は Supabase Auth。
 * ルート（/.well-known/oauth-protected-resource）と MCP サーバーのパスを差し込んだ URL
 * （/.well-known/oauth-protected-resource/api/mcp）の両方で同じ内容を返す。
 * MCP_ENABLED が "true" でなければ 404
 */
export function protectedResourceMetadataResponse(request: NextRequest): Response {
  if (!isMcpEnabled()) {
    return new Response(null, { status: 404 });
  }
  const metadata = generateProtectedResourceMetadata({
    authServerUrls: [supabaseAuthIssuer()],
    resourceUrl: mcpResourceUrl(request.nextUrl.origin),
    additionalMetadata: { resource_name: 'KarutaMatcher' },
  });
  return Response.json(metadata, {
    headers: { ...CORS_HEADERS, 'Cache-Control': 'max-age=3600' },
  });
}

/** 保護リソースのメタデータの CORS のプリフライト（MCP_ENABLED が "true" でなければ 404） */
export function protectedResourceMetadataOptions(): Response {
  if (!isMcpEnabled()) {
    return new Response(null, { status: 404 });
  }
  return metadataCorsOptionsRequestHandler()();
}

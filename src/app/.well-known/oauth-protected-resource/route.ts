import type { NextRequest } from 'next/server';

import {
  protectedResourceMetadataOptions,
  protectedResourceMetadataResponse,
} from '@/lib/mcp/protected-resource';

// 有効・無効とオリジンをリクエスト時に決めるため，静的化しない
export const dynamic = 'force-dynamic';

/** 保護リソースのメタデータ（RFC 9728．MCP サーバーの認可サーバーを AI クライアントに知らせる） */
export function GET(request: NextRequest): Response {
  return protectedResourceMetadataResponse(request);
}

/** CORS のプリフライト */
export function OPTIONS(): Response {
  return protectedResourceMetadataOptions();
}

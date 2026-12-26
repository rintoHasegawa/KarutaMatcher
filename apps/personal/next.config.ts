import path from 'node:path';

import type { NextConfig } from 'next';

/** リポジトリ直下．かるた会アプリのコード（src/）と node_modules を参照するため，ここを解決の起点にする */
const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

/** 全ルート共通のセキュリティヘッダー（かるた会アプリの next.config.ts と同じ値） */
const SECURITY_HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
];

const nextConfig: NextConfig = {
  turbopack: { root: REPO_ROOT },
  outputFileTracingRoot: REPO_ROOT,
  // エージェント向けの説明はリポジトリ直下の CLAUDE.md にある．next dev にこのディレクトリへ作らせない
  agentRules: false,
  // 127.0.0.1 と localhost のどちらで開いても開発サーバーの内部リソースを読めるようにする（開発時のみの設定）
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;

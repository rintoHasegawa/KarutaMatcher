import { NextResponse } from 'next/server';

// 環境変数はリクエスト時に読む（ビルド時の値で静的化されないようにする）
export const dynamic = 'force-dynamic';

/**
 * 稼働中のデプロイを識別するためのヘルスチェック（認証不要）。
 * ブラウザ検証（scripts/browser-verify/run.mjs）が「main の最新コミットが
 * staging に反映されたか」を判定するために使う。
 * 秘密情報・設定値は返さない（コミット SHA と環境名のみ）。
 */
export async function GET() {
  return NextResponse.json({
    commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
    env: process.env.VERCEL_ENV ?? 'local',
  });
}

import { NextResponse } from 'next/server';

// 環境変数はリクエスト時に読む（ビルド時の値で静的化されないようにする）
export const dynamic = 'force-dynamic';

/**
 * 稼働中のデプロイを識別するためのヘルスチェック（認証不要．staging では保護の通り抜けヘッダーで到達する）。
 * ブラウザ検証（scripts/browser-verify/run.mjs）が「main の最新コミットが
 * staging に反映されたか」を，リリースのワークフロー（release.yml）が本番への反映を判定するために使う。
 * 値は GitHub Actions がデプロイ時に Netlify CLI の --env で渡す（ホスティング固有の変数に依存しない。
 * Netlify の実行時の環境変数は Actions のジョブの env ではないため、デプロイごとに明示的に渡す）。
 * 秘密情報・設定値は返さない（コミット SHA と環境名のみ）。
 */
export async function GET() {
  return NextResponse.json({
    commit: process.env.APP_COMMIT_SHA || null,
    env: process.env.APP_ENV || 'local',
  });
}

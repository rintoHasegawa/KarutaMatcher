import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { AiConnectionsView } from '@/features/ai-connect/components/AiConnectionsView';
import { AI_CONNECTIONS_PATH } from '@/constants/mcp';
import { getLoginUser } from '@/lib/auth/login-user';
import { isMcpEnabled } from '@/lib/mcp/config';
import { createClient } from '@/lib/supabase/server';

// 有効・無効（環境変数）とログイン状態をリクエスト時に決めるため，静的化しない
// （静的化されるとビルド時の MCP_ENABLED で 404 が固定される）
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'AI 連携 | KarutaMatcher',
};

/**
 * AI 連携の管理画面（許可した AI クライアントの一覧・解除）。かるた会に属さないアカウント単位の画面。
 * (dashboard) に置かないのは，MCP が無効のとき未ログインでもログインへ送らず 404 にするため
 * （(dashboard) のレイアウトはページより先に未ログインをログインへ送る．同意画面と同じ扱い）。
 * MCP_ENABLED が "true" でなければ 404
 */
export default async function AiConnectionsPage() {
  if (!isMcpEnabled()) notFound();

  const supabase = await createClient();
  const user = await getLoginUser(supabase);

  if (!user) {
    redirect(`/login?${new URLSearchParams({ redirectTo: AI_CONNECTIONS_PATH })}`);
  }

  return <AiConnectionsView />;
}

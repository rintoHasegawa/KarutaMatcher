import { isMcpEnabled } from '@/lib/mcp/config';

import { OrganizationsHub } from './OrganizationsHub';

/**
 * かるた会一覧ハブ画面。ログイン後の既定遷移先。
 * 認証チェックは (dashboard)/layout.tsx が担うため、ここは UI の入口のみ。
 * AI 連携の導線は MCP が有効なときだけ出す（クライアントでは環境変数を読めないためここで判定して渡す）
 */
export default function OrganizationsPage() {
  return <OrganizationsHub showAiConnections={isMcpEnabled()} />;
}

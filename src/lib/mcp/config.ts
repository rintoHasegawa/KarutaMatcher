import { MCP_ENABLED_VALUE, MCP_PATH } from '@/constants/mcp';

/**
 * MCP サーバー（/api/mcp・保護リソースのメタデータ・同意画面）が有効か。
 * 既定は無効で，環境変数 MCP_ENABLED が "true" のときだけ有効にする。
 * OAuth のトークンからの書き込みを拒否する RLS が入るまで，main・staging・本番で
 * 有効にならないようにするため（TECH_01「読み取り専用の担保」）。
 */
export function isMcpEnabled(): boolean {
  // process.env.X をリテラルで参照する（Next.js / Netlify のアダプタが実行時に渡す環境変数を静的に拾えるようにするため）
  return process.env.MCP_ENABLED === MCP_ENABLED_VALUE;
}

/**
 * 認可サーバー（Supabase Auth）の issuer。アクセストークンの iss と，
 * 保護リソースのメタデータの authorization_servers に使う
 */
export function supabaseAuthIssuer(): string {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/+$/, '')}/auth/v1`;
}

/**
 * MCP サーバーの URL（保護リソースの識別子 resource）。
 * オリジンは X-Forwarded-Host 等のヘッダーではなくリクエストの URL から取る
 * （既存のログインの戻り先・招待の URL と同じ扱い．ヘッダーの偽装で別のオリジンを名乗らせない）
 * @param origin - リクエストのオリジン（`request.nextUrl.origin`）
 */
export function mcpResourceUrl(origin: string): string {
  return `${origin}${MCP_PATH}`;
}

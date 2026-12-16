import { NextResponse, type NextRequest } from 'next/server';

import { STAGING_AUTH_REALM, STAGING_BYPASS_HEADER } from '@/constants/staging';

/** staging 保護の設定（どちらか一方でも設定されていれば保護が有効になる） */
export type StagingProtectionConfig = {
  /** Basic 認証のパスワード（ユーザー名は問わない）．未設定ならブラウザからは通れない */
  password: string | null;
  /** 自動検証ツール用の通り抜けシークレット．未設定ならヘッダーでは通れない */
  bypassSecret: string | null;
};

/**
 * staging 保護の設定を環境変数から読む．両方とも未設定（空文字を含む）なら null（保護しない）．
 * 本番（Netlify の production コンテキスト）にはこれらの変数を置かないため，本番では常に null になる．
 * 片方だけが消えても保護は外れない（設定されている側の手段でしか通れなくなるだけ）．
 */
export function readStagingProtectionConfig(): StagingProtectionConfig | null {
  // process.env.X をリテラルで参照する（Next.js / Netlify のアダプタが Proxy の実行時に
  // 渡す環境変数を静的に拾えるようにするため．動的なキーや分割代入にしない）
  const password = process.env.STAGING_BASIC_AUTH_PASSWORD || null;
  const bypassSecret = process.env.STAGING_BYPASS_SECRET || null;
  if (!password && !bypassSecret) return null;
  return { password, bypassSecret };
}

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/**
 * 秘密の値の比較（タイミング攻撃対策）．
 * 長さの違いで早く返らないよう，両方を SHA-256 で同じ長さにしてから全バイトを比較する．
 * Web Crypto だけを使うので Node.js・Edge のどちらのランタイムでも動く．
 */
async function secretEquals(actual: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(actual), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Authorization: Basic ヘッダーからパスワードを取り出す（形式不正なら null） */
function parseBasicPassword(header: string | null): string | null {
  if (!header) return null;
  const match = /^Basic\s+([A-Za-z0-9+/]+={0,2})\s*$/i.exec(header);
  if (!match) return null;
  let decoded: string;
  try {
    const binary = atob(match[1]);
    decoded = new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
  const separator = decoded.indexOf(':');
  if (separator === -1) return null;
  return decoded.slice(separator + 1);
}

/**
 * リクエストが staging 保護を通れるか．
 * @param headers - リクエストヘッダー
 * @param config - readStagingProtectionConfig() の戻り値（null 以外）
 * @returns 通り抜けヘッダーか Basic 認証のどちらかが一致すれば true
 */
export async function isStagingRequestAuthorized(
  headers: Headers,
  config: StagingProtectionConfig,
): Promise<boolean> {
  const bypass = headers.get(STAGING_BYPASS_HEADER);
  if (config.bypassSecret && bypass && (await secretEquals(bypass, config.bypassSecret))) {
    return true;
  }
  const password = parseBasicPassword(headers.get('authorization'));
  if (config.password && password !== null && (await secretEquals(password, config.password))) {
    return true;
  }
  return false;
}

/**
 * staging 保護（Netlify の無料プランに無いアクセス制限をアプリ側で行う）．
 * 保護が有効で認証されていなければ 401（ブラウザに Basic 認証のダイアログを出させる）を返す．
 * 保護が無効（本番・ローカル）または認証済みなら null を返し，呼び出し側はそのまま処理を続ける．
 * Google ログインの戻り（/auth/callback）も，ブラウザが同じオリジンへ Basic 認証の資格情報を
 * 自動で付け直すため，ルートを除外せずに通れる．
 */
export async function guardStagingAccess(request: NextRequest): Promise<NextResponse | null> {
  const config = readStagingProtectionConfig();
  if (!config) return null;
  if (await isStagingRequestAuthorized(request.headers, config)) return null;
  return new NextResponse('Authentication required', {
    status: 401,
    headers: {
      'WWW-Authenticate': `Basic realm="${STAGING_AUTH_REALM}", charset="UTF-8"`,
      // 401 を CDN やブラウザにキャッシュさせない（認証後も 401 が返り続けるのを防ぐ）
      'Cache-Control': 'no-store',
    },
  });
}

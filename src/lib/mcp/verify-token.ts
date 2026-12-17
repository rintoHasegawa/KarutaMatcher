import { OAuthError, OAuthErrorCode, type AuthInfo } from '@modelcontextprotocol/server';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

import { MCP_TOKEN_ALGORITHMS, MCP_TOKEN_AUDIENCE } from '@/constants/mcp';
import { isUuid } from '@/utils/uuid';

import { supabaseAuthIssuer } from './config';

/** 検証済みトークンの AuthInfo.extra に入れる値 */
export type McpAuthExtra = { userId: string };

// JWKS は関数のインスタンスが生きている間キャッシュする（jose が鍵の取り直しの間隔も管理する）。
// issuer（Supabase の URL）ごとに作る
let cachedJwks: { url: string; getKey: JWTVerifyGetKey } | null = null;

function getJwks(issuer: string): JWTVerifyGetKey {
  const url = `${issuer}/.well-known/jwks.json`;
  if (!cachedJwks || cachedJwks.url !== url) {
    cachedJwks = { url, getKey: createRemoteJWKSet(new URL(url)) };
  }
  return cachedJwks.getKey;
}

function invalidToken(): OAuthError {
  // 理由（署名不正・期限切れ・client_id なし等）は返さない（トークンの中身や検証の仕組みを明かさない）
  return new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid token');
}

/**
 * MCP サーバーへの Bearer トークン（Supabase Auth の OAuth 2.1 サーバーが発行したアクセストークン）を検証する。
 *
 * - 署名を Supabase の JWKS（公開鍵）で確かめる。受け付けるのは非対称鍵（ES256・RS256）だけで，
 *   HS256（共有シークレット）のトークンは検証できないため 401 にする
 * - iss（Supabase Auth）・exp・aud = authenticated・role = authenticated を確かめる
 * - client_id クレームが無いトークン（通常のログインのトークン）は受け付けない。
 *   aud が authenticated 固定で MCP サーバーを指せないため，宛先の確認の代わりに
 *   OAuth クライアントに発行されたトークンかをこれで確かめる（TECH_01「MCP サーバーでのトークンの扱い」）
 *
 * mcp-handler の withMcpAuth に渡す。失敗時は OAuthError（invalid_token）を投げ，
 * withMcpAuth が 401 と WWW-Authenticate を返す。トークンはログ・エラーに出さない。
 *
 * @param _req - リクエスト（未使用．withMcpAuth の引数の形に合わせる）
 * @param bearerToken - Authorization: Bearer の値
 * @returns 検証済みのトークン情報（extra.userId にユーザー ID）
 */
export async function verifyMcpAccessToken(
  _req: Request,
  bearerToken?: string,
): Promise<AuthInfo> {
  if (!bearerToken) {
    throw new OAuthError(OAuthErrorCode.InvalidToken, 'No authorization provided');
  }

  const issuer = supabaseAuthIssuer();
  let payload;
  try {
    ({ payload } = await jwtVerify(bearerToken, getJwks(issuer), {
      issuer,
      audience: MCP_TOKEN_AUDIENCE,
      algorithms: [...MCP_TOKEN_ALGORITHMS],
      requiredClaims: ['exp', 'sub'],
    }));
  } catch (error) {
    // jose のエラーはトークンを含まないが，念のためエラーの種類だけを残す
    console.warn('MCP token verification failed:', error instanceof Error ? error.name : 'unknown');
    throw invalidToken();
  }

  const clientId = payload.client_id;
  if (payload.role !== MCP_TOKEN_AUDIENCE || typeof clientId !== 'string' || clientId === '') {
    throw invalidToken();
  }
  if (!isUuid(payload.sub)) {
    throw invalidToken();
  }

  const extra: McpAuthExtra = { userId: payload.sub };
  return {
    token: bearerToken,
    clientId,
    scopes: typeof payload.scope === 'string' ? payload.scope.split(' ').filter(Boolean) : [],
    expiresAt: payload.exp,
    extra,
  };
}

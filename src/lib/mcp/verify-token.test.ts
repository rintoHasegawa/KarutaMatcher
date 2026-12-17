// @vitest-environment node
import { OAuthError } from '@modelcontextprotocol/server';
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWK,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * 仕様（TECH_01「MCP サーバーでのトークンの扱い」，SPEC_02「認証不要な公開エンドポイント」）:
 * - 署名を Supabase の JWKS（<SUPABASE_URL>/auth/v1/.well-known/jwks.json）で確かめる．ES256・RS256 のみ（HS256 は不可）
 * - iss（Supabase Auth）・exp・aud = authenticated・role = authenticated を確かめる
 * - client_id クレームが無いトークン（通常のログインのトークン）は受け付けない
 * - 検証できなければ 401（invalid_token）．理由は返さない．トークンはログ・エラーに出さない
 */

// createRemoteJWKSet を，テスト用に生成した公開鍵の JWKS に差し替える（ネットワークに出ない）
const jwksState = vi.hoisted(() => ({
  getKey: null as unknown,
  requestedUrls: [] as string[],
}));

vi.mock('jose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jose')>();
  return {
    ...actual,
    createRemoteJWKSet: vi.fn((url: URL) => {
      jwksState.requestedUrls.push(url.toString());
      return ((...args: Parameters<JWTVerifyGetKey>) =>
        (jwksState.getKey as JWTVerifyGetKey)(...args)) as JWTVerifyGetKey;
    }),
  };
});

import { verifyMcpAccessToken } from './verify-token';

const SUPABASE_URL = 'http://127.0.0.1:54321';
const ISSUER = `${SUPABASE_URL}/auth/v1`;
const USER_ID = '11111111-2222-4333-8444-555555555555';

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;
let es256: KeyPair;
let rs256: KeyPair;
let otherEs256: KeyPair;

beforeAll(async () => {
  es256 = await generateKeyPair('ES256', { extractable: true });
  rs256 = await generateKeyPair('RS256', { extractable: true });
  otherEs256 = await generateKeyPair('ES256', { extractable: true });
  const esJwk: JWK = { ...(await exportJWK(es256.publicKey)), kid: 'es', alg: 'ES256', use: 'sig' };
  const rsJwk: JWK = { ...(await exportJWK(rs256.publicKey)), kid: 'rs', alg: 'RS256', use: 'sig' };
  jwksState.getKey = createLocalJWKSet({ keys: [esJwk, rsJwk] });
});

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const nowSec = () => Math.floor(Date.now() / 1000);

/** OAuth クライアントに発行された正しいトークンのクレーム */
function validClaims(overrides: JWTPayload = {}): JWTPayload {
  return {
    iss: ISSUER,
    aud: 'authenticated',
    role: 'authenticated',
    sub: USER_ID,
    client_id: 'client-abc',
    scope: 'openid email',
    iat: nowSec(),
    exp: nowSec() + 3600,
    ...overrides,
  };
}

async function sign(
  claims: JWTPayload,
  { alg = 'ES256', kid = 'es', key }: { alg?: string; kid?: string; key?: CryptoKey | Uint8Array } = {},
): Promise<string> {
  const signingKey = key ?? (alg === 'RS256' ? rs256.privateKey : es256.privateKey);
  return new SignJWT(claims).setProtectedHeader({ alg, kid, typ: 'JWT' }).sign(signingKey);
}

/** 未定義のクレームを取り除いたクレームで署名する（クレームが「無い」場合の確認用） */
async function signWithout(...names: string[]): Promise<string> {
  const claims = validClaims();
  for (const n of names) delete claims[n];
  return sign(claims);
}

const req = () => new Request('http://localhost:3000/api/mcp', { method: 'POST' });

/** invalid_token で拒否されること（理由をメッセージに含めないこと）を確かめる */
async function expectRejected(token: string | undefined) {
  const promise = verifyMcpAccessToken(req(), token);
  await expect(promise).rejects.toBeInstanceOf(OAuthError);
  const error = (await promise.catch((e: unknown) => e)) as OAuthError;
  expect(error.code).toBe('invalid_token');
  if (token) {
    // トークンそのものをエラーに含めない
    expect(error.message).not.toContain(token);
    expect(JSON.stringify(error)).not.toContain(token);
  }
  return error;
}

describe('verifyMcpAccessToken: 受け付けるトークン', () => {
  test('ES256 で署名された OAuth クライアントのトークンを受け付け，extra.userId に sub を入れる', async () => {
    const token = await sign(validClaims());

    const info = await verifyMcpAccessToken(req(), token);

    expect(info.token).toBe(token);
    expect(info.clientId).toBe('client-abc');
    expect(info.extra).toEqual({ userId: USER_ID });
    expect(info.scopes).toEqual(['openid', 'email']);
    expect(typeof info.expiresAt).toBe('number');
  });

  test('RS256 で署名されたトークンも受け付ける', async () => {
    const token = await sign(validClaims(), { alg: 'RS256', kid: 'rs' });

    const info = await verifyMcpAccessToken(req(), token);

    expect(info.extra).toEqual({ userId: USER_ID });
  });

  test('scope が無ければ scopes は空', async () => {
    const info = await verifyMcpAccessToken(req(), await signWithout('scope'));
    expect(info.scopes).toEqual([]);
  });

  test('JWKS は <SUPABASE_URL>/auth/v1/.well-known/jwks.json から取得する', async () => {
    await verifyMcpAccessToken(req(), await sign(validClaims()));
    expect(jwksState.requestedUrls).toContain(`${ISSUER}/.well-known/jwks.json`);
  });
});

describe('verifyMcpAccessToken: 拒否するトークン（401 / invalid_token）', () => {
  test('トークンが無い', async () => {
    await expectRejected(undefined);
  });

  test('空文字', async () => {
    await expectRejected('');
  });

  test('JWT の形でない', async () => {
    await expectRejected('not-a-jwt');
  });

  test('JWKS に無い鍵で署名された（署名が不正）', async () => {
    await expectRejected(await sign(validClaims(), { key: otherEs256.privateKey }));
  });

  test('署名部分を書き換えた', async () => {
    const token = await sign(validClaims());
    const [h, p] = token.split('.');
    const forged = await sign(validClaims(), { key: otherEs256.privateKey });
    await expectRejected(`${h}.${p}.${forged.split('.')[2]}`);
  });

  test('ペイロードを書き換えた（sub を別ユーザーに）', async () => {
    const token = await sign(validClaims());
    const [h, , s] = token.split('.');
    const payload = Buffer.from(
      JSON.stringify(validClaims({ sub: '99999999-2222-4333-8444-555555555555' })),
    ).toString('base64url');
    await expectRejected(`${h}.${payload}.${s}`);
  });

  test('HS256（共有シークレット）のトークンは受け付けない', async () => {
    const secret = new TextEncoder().encode('super-secret-jwt-token-with-at-least-32-characters-long');
    await expectRejected(await sign(validClaims(), { alg: 'HS256', key: secret }));
  });

  test('alg: none のトークンは受け付けない', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify(validClaims())).toString('base64url');
    await expectRejected(`${header}.${payload}.`);
  });

  test('期限切れ（exp が過去）', async () => {
    await expectRejected(await sign(validClaims({ iat: nowSec() - 7200, exp: nowSec() - 3600 })));
  });

  test('exp が無い', async () => {
    await expectRejected(await signWithout('exp'));
  });

  test('iss が別の Supabase', async () => {
    await expectRejected(await sign(validClaims({ iss: 'https://other.supabase.co/auth/v1' })));
  });

  test('iss が無い', async () => {
    await expectRejected(await signWithout('iss'));
  });

  test('aud が authenticated でない', async () => {
    await expectRejected(await sign(validClaims({ aud: 'anon' })));
  });

  test('aud が無い', async () => {
    await expectRejected(await signWithout('aud'));
  });

  test.each(['anon', 'service_role'])('role が %s', async (role) => {
    await expectRejected(await sign(validClaims({ role })));
  });

  test('role が無い', async () => {
    await expectRejected(await signWithout('role'));
  });

  test('client_id が無い（通常のログインのトークン）', async () => {
    await expectRejected(await signWithout('client_id'));
  });

  test('client_id が空文字', async () => {
    await expectRejected(await sign(validClaims({ client_id: '' })));
  });

  test('client_id が文字列でない', async () => {
    await expectRejected(await sign(validClaims({ client_id: 123 })));
  });

  test('sub が無い', async () => {
    await expectRejected(await signWithout('sub'));
  });

  test('sub が UUID の形でない', async () => {
    await expectRejected(await sign(validClaims({ sub: 'not-a-uuid' })));
  });
});

describe('verifyMcpAccessToken: 理由を明かさない・トークンをログに出さない', () => {
  test('拒否の理由が違ってもエラーの文言は同じ', async () => {
    const expired = await expectRejected(
      await sign(validClaims({ iat: nowSec() - 7200, exp: nowSec() - 3600 })),
    );
    const noClient = await expectRejected(await signWithout('client_id'));
    const badSig = await expectRejected(await sign(validClaims(), { key: otherEs256.privateKey }));
    const badSub = await expectRejected(await sign(validClaims({ sub: 'x' })));

    expect(new Set([expired.message, noClient.message, badSig.message, badSub.message]).size).toBe(1);
  });

  test('検証に失敗してもログにトークンを出さない', async () => {
    const logs: unknown[][] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logs.push(args);
      });
    }
    const token = await sign(validClaims({ iss: 'https://evil.example.com/auth/v1' }));

    await expectRejected(token);

    const dumped = logs.map((args) => args.map((a) => (a instanceof Error ? `${a.message}${a.stack}` : String(a))).join(' ')).join('\n');
    expect(dumped).not.toContain(token);
    // ペイロード部分（base64url）も出さない
    expect(dumped).not.toContain(token.split('.')[1]);
  });
});

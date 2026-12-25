// @vitest-environment node
import type { AuthInfo } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MCP_MESSAGES } from '@/constants/mcp';

import { rejectMcpBatch, rejectMcpCall } from './call-guard';

/**
 * 仕様: TECH_01「呼び出しごとの確認（回数の制限と，解除した連携の停止）」（Issue #297・#410）。
 *
 * Supabase クライアントは本物を使い，外部への通信（fetch）だけを差し替える
 * （利用者本人のトークンで呼ぶこと・通信の失敗も確かめるため）。DB 関数の判定そのものは DB テストで確かめる。
 */

const TOKEN = 'user-access-token-SECRET';
const ANON_KEY = 'anon-key';
const USER_ID = '11111111-2222-4333-8444-555555555555';
const METADATA_URL = 'https://app.example.com/.well-known/oauth-protected-resource/api/mcp';

const auth: AuthInfo = {
  token: TOKEN,
  clientId: 'client-abc',
  scopes: [],
  extra: { userId: USER_ID },
};

const fetchMock = vi.fn<typeof fetch>();
let logs: string[];

function dbReturns(body: unknown, status = 200) {
  fetchMock.mockImplementation(async () => Response.json(body, { status }));
}

function rejectionLogs() {
  return logs.filter((l) => l.includes('mcp_request_rejected')).map((l) => JSON.parse(l));
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://supabase.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', ANON_KEY);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  logs = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
  }
});

afterEach(() => {
  // どの結果でもトークンをログに出さない
  expect(logs.join('\n')).not.toContain(TOKEN);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('rejectMcpCall: 通す', () => {
  test('ok なら null を返し，断った記録を残さない', async () => {
    dbReturns({ status: 'ok' });

    expect(await rejectMcpCall(auth, METADATA_URL)).toBeNull();
    expect(rejectionLogs()).toEqual([]);
  });

  test('利用者本人のトークンで register_mcp_call を 1 回だけ，引数なしで呼ぶ', async () => {
    dbReturns({ status: 'ok' });

    await rejectMcpCall(auth, METADATA_URL);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('http://supabase.test/rest/v1/rpc/register_mcp_call');
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init?.body ?? '{}'))).toEqual({});
  });
});

describe('rejectMcpCall: 連携が解除されている', () => {
  test('401（invalid_token）と WWW-Authenticate（resource_metadata）を返し，理由とユーザー ID を 1 行残す', async () => {
    dbReturns({ status: 'session_revoked' });

    const res = await rejectMcpCall(auth, METADATA_URL);

    expect(res?.status).toBe(401);
    const www = res!.headers.get('www-authenticate') ?? '';
    expect(www).toMatch(/^Bearer /);
    expect(www).toContain('error="invalid_token"');
    expect(www).toContain(`resource_metadata="${METADATA_URL}"`);
    expect(await res!.text()).not.toContain(TOKEN);
    expect(rejectionLogs()).toEqual([
      { event: 'mcp_request_rejected', reason: 'session_revoked', user_id: USER_ID },
    ]);
  });
});

describe('rejectMcpCall: 回数の上限', () => {
  // 上限の値は DB が返すものを使う（アプリに 60・1,000 を持たない）ため，既定と違う値でも確かめる
  test.each([
    [60, 23],
    [5, 1],
  ])('1 分の上限（%i 回，残り %i 秒）: 429・Retry-After と，上限・待つ秒数を書いた文言', async (limit, retryAfter) => {
    dbReturns({ status: 'rate_limited', scope: 'minute', limit, retry_after: retryAfter });

    const res = await rejectMcpCall(auth, METADATA_URL);

    expect(res?.status).toBe(429);
    expect(res!.headers.get('retry-after')).toBe(String(retryAfter));
    const body = await res!.json();
    expect(body).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: expect.any(Number) } });
    expect(body.error.message).toContain('1 分');
    expect(body.error.message).toContain(`${limit} 回`);
    expect(body.error.message).toContain(`${retryAfter} 秒`);
    expect(rejectionLogs()).toEqual([
      { event: 'mcp_request_rejected', reason: 'rate_limited_minute', user_id: USER_ID },
    ]);
  });

  test('1 日の上限: 429・Retry-After と，上限・日本時間の 0 時まで使えないことを書いた文言', async () => {
    dbReturns({ status: 'rate_limited', scope: 'day', limit: 1000, retry_after: 34567 });

    const res = await rejectMcpCall(auth, METADATA_URL);

    expect(res?.status).toBe(429);
    expect(res!.headers.get('retry-after')).toBe('34567');
    const { error } = await res!.json();
    expect(error.message).toContain('1 日');
    expect(error.message).toContain('1000 回');
    expect(error.message).toMatch(/日本時間の午前 0 時/);
    expect(rejectionLogs()).toEqual([
      { event: 'mcp_request_rejected', reason: 'rate_limited_day', user_id: USER_ID },
    ]);
  });
});

describe('rejectMcpCall: 確かめられなかった（通さない側に倒す）', () => {
  test.each([
    ['DB のエラー', () => dbReturns({ message: 'secret_table is broken', code: 'XX000' }, 500)],
    ['権限のエラー', () => dbReturns({ message: 'mcp_call_forbidden', code: '42501' }, 403)],
    ['通信の失敗', () => fetchMock.mockRejectedValue(new TypeError('fetch failed'))],
    ['null', () => dbReturns(null)],
    ['知らない status', () => dbReturns({ status: 'something_new' })],
    ['項目の欠けた rate_limited', () => dbReturns({ status: 'rate_limited', scope: 'minute' })],
  ])('%s なら 503 を返し，内部の詳細を含めない', async (_label, arrange) => {
    arrange();

    const res = await rejectMcpCall(auth, METADATA_URL);

    expect(res?.status).toBe(503);
    const text = await res!.text();
    expect(JSON.parse(text)).toMatchObject({ jsonrpc: '2.0', id: null, error: { message: expect.any(String) } });
    expect(text).not.toMatch(/secret_table|mcp_call_forbidden|fetch failed/);
    expect(logs.length).toBeGreaterThan(0);
  });
});

describe('rejectMcpBatch: 複数の呼び出しをまとめた配列', () => {
  const CALL = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'create_player', arguments: { name: 'ひみつの選手' } },
  };

  function post(body: string): Request {
    return new Request('https://app.example.com/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body,
    });
  }

  test.each([
    ['2 件', JSON.stringify([CALL, { ...CALL, id: 2 }])],
    ['1 件', JSON.stringify([CALL])],
    ['0 件', '[]'],
    ['前後に空白のある配列', ' \n[ ]\n'],
    ['JSON-RPC でない要素の配列', '[1, null, "a"]'],
  ])('%s: 400（-32600）を返し，DB に触れず，理由とユーザー ID だけを 1 行残す', async (_label, body) => {
    const res = await rejectMcpBatch(post(body), auth);

    expect(res?.status).toBe(400);
    expect(await res!.json()).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: MCP_MESSAGES.batchNotSupported },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rejectionLogs()).toEqual([{ event: 'mcp_request_rejected', reason: 'batch', user_id: USER_ID }]);
    expect(logs).toHaveLength(1);
  });

  test.each([
    ['1 件の呼び出し', JSON.stringify(CALL)],
    ['配列を中に含むオブジェクト', JSON.stringify({ ...CALL, params: [CALL, CALL] })],
    ['null', 'null'],
    ['配列の形をした文字列', '"[]"'],
    ['JSON として読めない本文', '[{ broken'],
    ['空の本文', ''],
  ])('%s: null を返して記録を残さず，後の処理が本文を読める', async (_label, body) => {
    const request = post(body);

    expect(await rejectMcpBatch(request, auth)).toBeNull();
    expect(logs).toEqual([]);
    expect(await request.text()).toBe(body);
  });

  test.each(['GET', 'DELETE'])('%s（本文なし）: null を返す', async (method) => {
    expect(await rejectMcpBatch(new Request('https://app.example.com/api/mcp', { method }), auth)).toBeNull();
    expect(logs).toEqual([]);
  });
});

// @vitest-environment node
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

import { ORG_ID_HEADER } from '@/constants/org';

import { apiFetch, readApiErrorMessage, setActiveOrgId } from './client';
import { estimateServerTime } from './server-clock';

/**
 * apiFetch は「アクティブなかるた会 ID」を x-org-id ヘッダとして自動付与する
 * fetch ラッパ。サーバ側の getSession はこのヘッダでアクティブ org を判定するため、
 * ヘッダ付与の挙動を検証する。
 */

/** 直近の fetch 呼び出しに渡った Headers を取り出す */
function lastHeaders(fetchMock: ReturnType<typeof vi.fn>): Headers {
  const init = fetchMock.mock.calls.at(-1)?.[1] as RequestInit | undefined;
  return new Headers(init?.headers);
}

describe('apiFetch', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    setActiveOrgId(null);
  });

  afterEach(() => {
    setActiveOrgId(null);
    vi.restoreAllMocks();
  });

  test('アクティブ org が設定されていれば x-org-id ヘッダを付与する', async () => {
    setActiveOrgId('org-123');

    await apiFetch('/api/players');

    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/players');
    expect(lastHeaders(fetchMock).get(ORG_ID_HEADER)).toBe('org-123');
  });

  test('アクティブ org 未設定なら x-org-id ヘッダは付与しない', async () => {
    await apiFetch('/api/players');

    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    expect(lastHeaders(fetchMock).get(ORG_ID_HEADER)).toBeNull();
  });

  test('既存の options.headers を保持したまま x-org-id を追加する', async () => {
    setActiveOrgId('org-x');

    await apiFetch('/api/players', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });

    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    const headers = lastHeaders(fetchMock);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get(ORG_ID_HEADER)).toBe('org-x');
    // method / body などその他の options も引き継がれる
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{}');
  });

  test('setActiveOrgId(null) でアクティブ org を解除できる', async () => {
    setActiveOrgId('org-1');
    setActiveOrgId(null);

    await apiFetch('/api/players');

    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    expect(lastHeaders(fetchMock).get(ORG_ID_HEADER)).toBeNull();
  });

  test('切り替えた org の ID が付与される', async () => {
    setActiveOrgId('org-1');
    await apiFetch('/api/players');
    setActiveOrgId('org-2');
    await apiFetch('/api/players');

    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    expect(new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers).get(ORG_ID_HEADER)).toBe('org-1');
    expect(new Headers((fetchMock.mock.calls[1][1] as RequestInit).headers).get(ORG_ID_HEADER)).toBe('org-2');
  });

  // 仕様（Issue #258）: 入力途中の共有で使う番号の下限を，API の応答の Date から見積もる
  test('応答の Date でサーバーの時刻の見積もりを更新し，応答はそのまま返す', async () => {
    const serverTime = Date.parse('2090-01-01T00:00:00Z');
    const res = new Response('{}', { status: 409, headers: { date: new Date(serverTime).toUTCString() } });
    vi.mocked(fetch).mockResolvedValue(res);
    expect(estimateServerTime()).toBeLessThan(serverTime);

    expect(await apiFetch('/api/players')).toBe(res);

    expect(estimateServerTime()).toBeGreaterThanOrEqual(serverTime);
    expect(estimateServerTime()).toBeLessThan(serverTime + 60_000);
  });

  test('通信に失敗したら，そのまま例外を投げる', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('offline'));
    await expect(apiFetch('/api/players')).rejects.toThrow('offline');
  });
});

/**
 * 仕様（SPEC_01「選手管理 > 送信失敗の表示」）:
 * API のエラー本文（{ error }）があればそれを表示し，無ければ定型文を表示する．
 */
describe('readApiErrorMessage', () => {
  const FALLBACK = '定型文';

  function jsonRes(body: unknown, status = 400) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  test('本文が { error: string } ならその error を返す', async () => {
    expect(await readApiErrorMessage(jsonRes({ error: '名前は必須です' }), FALLBACK)).toBe('名前は必須です');
  });

  test('error 以外のキーがあっても error を返す', async () => {
    expect(await readApiErrorMessage(jsonRes({ error: 'NG', detail: 'x' }, 500), FALLBACK)).toBe('NG');
  });

  test('本文が空なら fallback を返す', async () => {
    expect(await readApiErrorMessage(new Response(null, { status: 500 }), FALLBACK)).toBe(FALLBACK);
  });

  test('本文が JSON でない（HTML 等）なら fallback を返す', async () => {
    const res = new Response('<html>Internal Server Error</html>', { status: 500 });
    expect(await readApiErrorMessage(res, FALLBACK)).toBe(FALLBACK);
  });

  test('JSON だが error キーが無ければ fallback を返す', async () => {
    expect(await readApiErrorMessage(jsonRes({ message: 'x' }, 500), FALLBACK)).toBe(FALLBACK);
  });

  test.each([
    ['空文字', ''],
    ['数値', 123],
    ['null', null],
    ['オブジェクト', { message: 'x' }],
  ])('error が空でない文字列でない（%s）なら fallback を返す', async (_label, error) => {
    expect(await readApiErrorMessage(jsonRes({ error }), FALLBACK)).toBe(FALLBACK);
  });

  test.each([
    ['null', null],
    ['文字列', 'エラー'],
    ['配列', ['エラー']],
  ])('JSON の値がオブジェクトでない（%s）なら fallback を返す', async (_label, body) => {
    expect(await readApiErrorMessage(jsonRes(body), FALLBACK)).toBe(FALLBACK);
  });
});

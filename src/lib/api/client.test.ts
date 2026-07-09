import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

import { ORG_ID_HEADER } from '@/constants/org';

import { apiFetch, setActiveOrgId } from './client';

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
});

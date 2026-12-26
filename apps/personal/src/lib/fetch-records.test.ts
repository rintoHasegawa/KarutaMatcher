import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { fetchRecords } from './fetch-records';

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const html = (status: number) =>
  new Response('<html>ログインしてください</html>', {
    status,
    headers: { 'Content-Type': 'text/html' },
  });

describe('fetchRecords: 記録を受け取れないときは，例外を投げずに error', () => {
  test('圏外', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await fetchRecords()).toEqual({ status: 'error' });
  });

  test.each([
    ['公衆 Wi-Fi の認証画面（200 の HTML）', () => html(200)],
    ['503 の HTML', () => html(503)],
    ['API の 503', () => Response.json({ status: 'error' }, { status: 503 })],
    ['途中で切れた JSON', () => new Response('{"status":"ok","records":{')],
    ['空の応答', () => new Response('')],
    ['null', () => Response.json(null)],
    ['文字列', () => Response.json('ok')],
    ['知らない status', () => Response.json({ status: 'unknown' })],
    [
      'status の無い JSON',
      () => Response.json({ message: 'Internal Server Error' }, { status: 500 }),
    ],
  ])('%s', async (_label, respond) => {
    fetchMock.mockResolvedValue(respond());
    expect(await fetchRecords()).toEqual({ status: 'error' });
  });

  test('応答が無いまま時間切れになった', async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );

    const result = fetchRecords();
    controller.abort(new DOMException('timed out', 'TimeoutError'));

    expect(await result).toEqual({ status: 'error' });
    expect(timeout.mock.calls[0][0]).toBeGreaterThan(0);
    expect(timeout.mock.calls[0][0]).toBeLessThanOrEqual(60_000);
  });
});

describe('fetchRecords: 受け取れたとき', () => {
  test.each([
    [200, { status: 'ok', records: { userId: 'user-1' } }],
    [200, { status: 'not-linked', clubNames: ['A会'] }],
    [401, { status: 'signed-out' }],
  ])('%d の応答の結果をそのまま返す', async (status, body) => {
    fetchMock.mockResolvedValue(Response.json(body, { status }));
    expect(await fetchRecords()).toEqual(body);
  });

  test('条件を付けず，キャッシュを使わずに読む', async () => {
    fetchMock.mockResolvedValue(Response.json({ status: 'signed-out' }));
    await fetchRecords();

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/records');
    expect(init).toMatchObject({ cache: 'no-store' });
    expect(init?.body).toBeUndefined();
  });
});

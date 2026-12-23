// @vitest-environment node
import { afterEach, beforeEach, describe, test, expect, vi } from 'vitest';

import { CHOUSEISAN_FETCH_TIMEOUT_MS, CHOUSEISAN_MAX_RESPONSE_BYTES } from '@/constants/attendance';

import { ChouseisanFetchError, fetchChouseisanHtml } from './fetch';

const HASH = '0123456789abcdef0123456789abcdef';

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 呼び出しの失敗を ChouseisanFetchError として受け取る */
async function captureError(promise: Promise<unknown>): Promise<ChouseisanFetchError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ChouseisanFetchError);
    return error as ChouseisanFetchError;
  }
  throw new Error('expected to throw');
}

/** 本文をチャンクに分けて流す Response（Content-Length なし） */
function streamingResponse(chunks: Uint8Array[], onCancel?: () => void): Response {
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++]);
      } else {
        controller.close();
      }
    },
    cancel() {
      onCancel?.();
    },
  });
  return new Response(body, { status: 200 });
}

describe('fetchChouseisanHtml', () => {
  describe('取得先と要求の内容', () => {
    test('ハッシュから組み立てた https://chouseisan.com/s?h=... に GET する', async () => {
      fetchMock.mockResolvedValue(new Response('<html></html>', { status: 200 }));

      await fetchChouseisanHtml(HASH);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(`https://chouseisan.com/s?h=${HASH}`);
      expect(init?.method ?? 'GET').toBe('GET');
    });

    test('リダイレクトを追わない（redirect: manual）', async () => {
      fetchMock.mockResolvedValue(new Response('', { status: 200 }));
      await fetchChouseisanHtml(HASH);
      expect(fetchMock.mock.calls[0][1]?.redirect).toBe('manual');
    });

    test('Cookie・認証情報を送らない', async () => {
      fetchMock.mockResolvedValue(new Response('', { status: 200 }));
      await fetchChouseisanHtml(HASH);
      const init = fetchMock.mock.calls[0][1];
      expect(init?.credentials).toBe('omit');
      const headers = new Headers(init?.headers);
      expect(headers.has('cookie')).toBe(false);
      expect(headers.has('authorization')).toBe(false);
    });

    test('User-Agent はアプリ名だけ（利用者・かるた会の情報を含まない）', async () => {
      fetchMock.mockResolvedValue(new Response('', { status: 200 }));
      await fetchChouseisanHtml(HASH);
      const ua = new Headers(fetchMock.mock.calls[0][1]?.headers).get('user-agent');
      expect(ua).toContain('KarutaMatcher');
      expect(ua).not.toMatch(/@|[0-9a-f]{8}-[0-9a-f]{4}/i);
    });

    test('タイムアウト付きの signal を渡す', async () => {
      fetchMock.mockResolvedValue(new Response('', { status: 200 }));
      await fetchChouseisanHtml(HASH);
      expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    });

    test('タイムアウトは 10 秒', () => {
      expect(CHOUSEISAN_FETCH_TIMEOUT_MS).toBe(10_000);
    });

    test('ハッシュの形が違えば取得せずに失敗する', async () => {
      const error = await captureError(fetchChouseisanHtml('../../evil'));
      expect(fetchMock).not.toHaveBeenCalled();
      expect(error.kind).toBe('not_found');
    });
  });

  describe('成功', () => {
    test('200 の本文（UTF-8）をそのまま返す', async () => {
      const html = '<html><script>window.Chouseisan = {"event": {"name": "練習"}};</script></html>';
      fetchMock.mockResolvedValue(new Response(html, { status: 200 }));
      await expect(fetchChouseisanHtml(HASH)).resolves.toBe(html);
    });

    test('チャンクに分かれた本文をつなげて返す（マルチバイト文字がチャンクの境目で切れても）', async () => {
      const bytes = new TextEncoder().encode('出欠表テスト');
      const chunks = [bytes.slice(0, 4), bytes.slice(4, 10), bytes.slice(10)];
      fetchMock.mockResolvedValue(streamingResponse(chunks));
      await expect(fetchChouseisanHtml(HASH)).resolves.toBe('出欠表テスト');
    });

    test('ちょうど 2MB の本文は受け付ける', async () => {
      const body = new Uint8Array(CHOUSEISAN_MAX_RESPONSE_BYTES).fill(0x61);
      fetchMock.mockResolvedValue(streamingResponse([body]));
      const html = await fetchChouseisanHtml(HASH);
      expect(html.length).toBe(CHOUSEISAN_MAX_RESPONSE_BYTES);
    });
  });

  describe('失敗', () => {
    test('404 は not_found', async () => {
      fetchMock.mockResolvedValue(new Response('not found', { status: 404 }));
      const error = await captureError(fetchChouseisanHtml(HASH));
      expect(error.kind).toBe('not_found');
    });

    test.each([301, 302, 307, 308])('リダイレクト（%i）は追わずに network', async (status) => {
      fetchMock.mockResolvedValue(
        new Response(null, { status, headers: { location: 'https://evil.example/' } }),
      );
      const error = await captureError(fetchChouseisanHtml(HASH));
      expect(error.kind).toBe('network');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    test('redirect: manual の opaqueredirect（status 0）も network', async () => {
      const res = new Response(null, { status: 200 });
      Object.defineProperty(res, 'status', { value: 0 });
      Object.defineProperty(res, 'type', { value: 'opaqueredirect' });
      fetchMock.mockResolvedValue(res);
      const error = await captureError(fetchChouseisanHtml(HASH));
      expect(error.kind).toBe('network');
    });

    test.each([500, 502, 503, 403, 429, 204])('%i は network', async (status) => {
      fetchMock.mockResolvedValue(new Response(status === 204 ? null : 'x', { status }));
      const error = await captureError(fetchChouseisanHtml(HASH));
      expect(error.kind).toBe('network');
    });

    test('つながらない（fetch が例外）は network', async () => {
      fetchMock.mockRejectedValue(new TypeError('fetch failed'));
      const error = await captureError(fetchChouseisanHtml(HASH));
      expect(error.kind).toBe('network');
    });

    test('タイムアウト（AbortSignal による中断）は network', async () => {
      fetchMock.mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      const error = await captureError(fetchChouseisanHtml(HASH));
      expect(error.kind).toBe('network');
    });

    test('Content-Length が 2MB を超えれば本文を読まずに network', async () => {
      const body = new ReadableStream<Uint8Array>({
        pull() {
          throw new Error('body should not be read');
        },
      });
      fetchMock.mockResolvedValue(
        new Response(body, {
          status: 200,
          headers: { 'content-length': String(CHOUSEISAN_MAX_RESPONSE_BYTES + 1) },
        }),
      );
      const error = await captureError(fetchChouseisanHtml(HASH));
      expect(error.kind).toBe('network');
    });

    test('Content-Length が無くても，読んだ量が 2MB を超えたら読むのをやめて network', async () => {
      const chunk = new Uint8Array(1024 * 1024).fill(0x61);
      let cancelled = false;
      let pulls = 0;
      let index = 0;
      const total = 10;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls++;
          if (index++ < total) controller.enqueue(chunk);
          else controller.close();
        },
        cancel() {
          cancelled = true;
        },
      });
      fetchMock.mockResolvedValue(new Response(body, { status: 200 }));

      const error = await captureError(fetchChouseisanHtml(HASH));

      expect(error.kind).toBe('network');
      expect(cancelled).toBe(true);
      // 上限を超えた時点で読むのをやめる（10MB すべては読まない）
      expect(pulls).toBeLessThan(total);
    });

    test('Content-Length が実際より小さく偽られていても，読んだ量で上限を確かめる', async () => {
      const chunk = new Uint8Array(CHOUSEISAN_MAX_RESPONSE_BYTES + 1).fill(0x61);
      const res = streamingResponse([chunk]);
      res.headers.set('content-length', '10');
      fetchMock.mockResolvedValue(res);
      const error = await captureError(fetchChouseisanHtml(HASH));
      expect(error.kind).toBe('network');
    });

    test('本文の読み込み中の失敗は network', async () => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new Error('connection reset'));
        },
      });
      fetchMock.mockResolvedValue(new Response(body, { status: 200 }));
      const error = await captureError(fetchChouseisanHtml(HASH));
      expect(error.kind).toBe('network');
    });
  });
});

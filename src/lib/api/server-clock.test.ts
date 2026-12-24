// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

/** 見積もりはモジュール変数で持つため，テストごとに読み込み直す */
async function loadClock() {
  vi.resetModules();
  return import('./server-clock');
}

const SERVER_TIME = Date.parse('2026-12-24T03:00:00Z');

function responseAt(time: number): Response {
  return new Response(null, { headers: { date: new Date(time).toUTCString() } });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('サーバーの時刻の見積もり', () => {
  test('応答を受け取るまでは 0', async () => {
    const { estimateServerTime } = await loadClock();
    expect(estimateServerTime()).toBe(0);
  });

  test('応答の Date から見積もり，経過時間の分だけ整数で進む', async () => {
    const { estimateServerTime, noteServerTime } = await loadClock();
    noteServerTime(responseAt(SERVER_TIME));
    expect(estimateServerTime()).toBe(SERVER_TIME);
    vi.advanceTimersByTime(1500);
    expect(estimateServerTime()).toBe(SERVER_TIME + 1500);
    expect(Number.isInteger(estimateServerTime())).toBe(true);
  });

  test('端末の時計を変えても影響しない', async () => {
    const { estimateServerTime, noteServerTime } = await loadClock();
    noteServerTime(responseAt(SERVER_TIME));
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    expect(estimateServerTime()).toBe(SERVER_TIME);
  });

  test('遅れて届いた応答では戻らず，より進んだ応答では進む', async () => {
    const { estimateServerTime, noteServerTime } = await loadClock();
    noteServerTime(responseAt(SERVER_TIME));
    vi.advanceTimersByTime(5000);
    noteServerTime(responseAt(SERVER_TIME + 1000));
    expect(estimateServerTime()).toBe(SERVER_TIME + 5000);
    noteServerTime(responseAt(SERVER_TIME + 8000));
    expect(estimateServerTime()).toBe(SERVER_TIME + 8000);
  });

  test.each<[string, Response | undefined]>([
    ['応答なし', undefined],
    ['Date なし', new Response(null)],
    ['読めない Date', new Response(null, { headers: { date: 'not a date' } })],
    ['headers の無い応答', { ok: true } as Response],
  ])('%s では何も変えない', async (_label, res) => {
    const { estimateServerTime, noteServerTime } = await loadClock();
    noteServerTime(res);
    expect(estimateServerTime()).toBe(0);
    noteServerTime(responseAt(SERVER_TIME));
    noteServerTime(res);
    expect(estimateServerTime()).toBe(SERVER_TIME);
  });
});

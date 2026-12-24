// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createThrottledSender } from './throttled-sender';

const MAX = 4;
const WINDOW = 30_000;

/** 送るたびに，その時点の内容と時刻を記録する送信係を作る */
function setup() {
  const state = { content: '', ready: true };
  const sent: { content: string; at: number }[] = [];
  const start = Date.now();
  const sender = createThrottledSender(
    () => {
      if (!state.ready) return false;
      sent.push({ content: state.content, at: Date.now() - start });
      return true;
    },
    { max: MAX, windowMs: WINDOW },
  );
  const request = (content: string) => {
    state.content = content;
    sender.request();
  };
  return { state, sent, sender, request, contents: () => sent.map((s) => s.content) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

// 仕様（SPEC_01「在席表示」）: 30 秒に 4 回まで送り，超えた分は最後の内容だけを，送れるようになったときに送る
describe('createThrottledSender', () => {
  test('上限の回数までは即座に送る', () => {
    const { request, contents } = setup();
    for (const c of ['a', 'b', 'c', 'd']) request(c);
    expect(contents()).toEqual(['a', 'b', 'c', 'd']);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('超えた分は 1 回にまとめ，最も古い送信から windowMs 後に最後の内容を送る', () => {
    const { request, sent, contents } = setup();
    request('a');
    vi.advanceTimersByTime(10_000);
    for (const c of ['b', 'c', 'd', 'e', 'f', 'g']) request(c);
    expect(contents()).toEqual(['a', 'b', 'c', 'd']);

    vi.advanceTimersByTime(WINDOW - 10_000 - 1);
    expect(sent).toHaveLength(4);
    vi.advanceTimersByTime(1);
    expect(sent.at(-1)).toEqual({ content: 'g', at: WINDOW });

    vi.advanceTimersByTime(WINDOW * 3);
    expect(sent).toHaveLength(5);
  });

  test('間隔をどう変えて頼んでも，windowMs のどの区間でも max 回以下で，最後の内容は必ず送る', () => {
    const { request, sent } = setup();
    // 再現できるよう，決まった種の疑似乱数で間隔を決める
    let seed = 1;
    for (let i = 0; i < 500; i++) {
      request(String(i));
      seed = (seed * 48_271) % 2_147_483_647;
      vi.advanceTimersByTime(seed % (i % 2 === 0 ? 1_000 : 15_000));
    }
    vi.advanceTimersByTime(WINDOW);

    expect(sent.length).toBeGreaterThan(MAX * 10);
    for (let i = MAX; i < sent.length; i++) {
      expect(sent[i].at - sent[i - MAX].at).toBeGreaterThanOrEqual(WINDOW);
    }
    expect(sent.at(-1)?.content).toBe('499');
  });

  test('send が false を返した分は回数に数えない', () => {
    const { state, request, contents } = setup();
    state.ready = false;
    for (let i = 0; i < 10; i++) request('x');
    state.ready = true;
    for (const c of ['a', 'b', 'c', 'd', 'e']) request(c);
    expect(contents()).toEqual(['a', 'b', 'c', 'd']);
  });

  test('cancel で待っている送信は消えるが，送った回数は残る', () => {
    const { sender, request, contents } = setup();
    for (const c of ['a', 'b', 'c', 'd', 'e']) request(c);
    sender.cancel();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(10_000);
    request('f');
    expect(contents()).toEqual(['a', 'b', 'c', 'd']);
    vi.advanceTimersByTime(WINDOW - 10_000);
    expect(contents()).toEqual(['a', 'b', 'c', 'd', 'f']);
  });

  describe.each([
    ['10 秒', 10_000],
    ['1 時間', 3_600_000],
  ])('端末の時計が %s戻されても，windowMs より長く待たない', (_, back) => {
    test('待ち始める前に戻された', () => {
      const { request, contents } = setup();
      for (const c of ['a', 'b', 'c', 'd']) request(c);
      vi.setSystemTime(Date.now() - back);
      request('e');
      vi.advanceTimersByTime(WINDOW);
      expect(contents()).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    test('待っている間に戻された', () => {
      const { request, contents } = setup();
      for (const c of ['a', 'b', 'c', 'd', 'e']) request(c);
      vi.setSystemTime(Date.now() - back);
      vi.advanceTimersByTime(WINDOW);
      expect(contents()).toEqual(['a', 'b', 'c', 'd', 'e']);
    });
  });
});

import { act, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { RealtimeTable } from '@/constants/realtime';

/**
 * supabase-js の Realtime をまねる最小の偽物．
 * 参加（subscribe）の状態・Broadcast・Presence の同期を手元から流せる
 */
type Handler = { type: string; filter: { event?: string }; cb: (arg: unknown) => void };

class FakeChannel {
  handlers: Handler[] = [];
  subscribeCb: ((state: string, err?: unknown) => void) | null = null;
  presence: Record<string, unknown[]> = {};
  track = vi.fn<(meta: unknown) => Promise<string>>(async () => 'ok');
  constructor(
    public topic: string,
    public opts: unknown,
  ) {}
  on(type: string, filter: { event?: string }, cb: (arg: unknown) => void) {
    this.handlers.push({ type, filter, cb });
    return this;
  }
  subscribe(cb: (state: string, err?: unknown) => void) {
    order.push('subscribe');
    this.subscribeCb = cb;
    return this;
  }
  presenceState() {
    return this.presence;
  }
  /** テスト用: 参加状態を流す */
  setState(state: string) {
    act(() => this.subscribeCb?.(state));
  }
  broadcast(event: string, payload: unknown) {
    act(() => {
      for (const h of this.handlers) {
        if (h.type === 'broadcast' && h.filter.event === event) h.cb({ payload });
      }
    });
  }
  syncPresence(state: Record<string, unknown[]>) {
    this.presence = state;
    act(() => {
      for (const h of this.handlers)
        if (h.type === 'presence' && h.filter.event === 'sync') h.cb({});
    });
  }
}

let order: string[] = [];
let channels: FakeChannel[] = [];
let setAuthImpl: () => Promise<void>;
let removeChannelImpl: (ch: FakeChannel) => Promise<unknown>;
const setAuth = vi.fn(() => {
  order.push('setAuth:start');
  return setAuthImpl().then(() => {
    order.push('setAuth:done');
  });
});
const removeChannel = vi.fn((ch: FakeChannel) => removeChannelImpl(ch));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    realtime: { setAuth },
    channel: (topic: string, opts: unknown) => {
      const ch = new FakeChannel(topic, opts);
      channels.push(ch);
      order.push('channel');
      return ch;
    },
    removeChannel,
  }),
}));

import { RealtimeProvider, useRealtime, type DbChangeListener } from './realtime-context';

const ORG = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <RealtimeProvider orgId={ORG} userId="me" displayName="自分">
      {children}
    </RealtimeProvider>
  );
}

async function renderJoined() {
  const hook = renderHook(() => useRealtime(), { wrapper });
  await waitFor(() => expect(channels).toHaveLength(1));
  return { ...hook, channel: channels[0] };
}

beforeEach(() => {
  order = [];
  channels = [];
  setAuth.mockClear();
  removeChannel.mockClear();
  setAuthImpl = async () => {};
  removeChannelImpl = async () => 'ok';
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('RealtimeProvider', () => {
  test('かるた会ごとの private チャンネル org:<会 ID> に 1 本だけ参加する', async () => {
    const { channel } = await renderJoined();
    expect(channel.topic).toBe(`org:${ORG}`);
    expect(channel.opts).toMatchObject({ config: { private: true } });
    expect(channels).toHaveLength(1);
  });

  test('参加（subscribe）より前に引数なしの setAuth() を呼び，その完了を待つ', async () => {
    const auth = deferred();
    setAuthImpl = () => auth.promise;
    renderHook(() => useRealtime(), { wrapper });

    await waitFor(() => expect(setAuth).toHaveBeenCalledTimes(1));
    expect(setAuth).toHaveBeenCalledWith();
    // setAuth が終わるまでチャンネルを作らない
    await new Promise((r) => setTimeout(r, 10));
    expect(channels).toHaveLength(0);

    await act(async () => auth.resolve());
    await waitFor(() => expect(channels).toHaveLength(1));
    expect(order).toEqual(['setAuth:start', 'setAuth:done', 'channel', 'subscribe']);
  });

  test('setAuth が失敗しても参加は試みる', async () => {
    setAuthImpl = () => Promise.reject(new Error('no session'));
    await renderJoined();
    expect(order).toContain('subscribe');
  });

  test('参加に成功すると status が connected になり，購読者へ null（全部取り直し）を通知する', async () => {
    const { result, channel } = await renderJoined();
    expect(result.current?.status).toBe('connecting');
    const listener = vi.fn<DbChangeListener>();
    act(() => {
      result.current!.subscribeDbChanges(listener);
    });

    channel.setState('SUBSCRIBED');
    expect(result.current?.status).toBe('connected');
    expect(listener).toHaveBeenCalledWith(null);
  });

  test('切断して再参加するたびに null を通知する', async () => {
    const { result, channel } = await renderJoined();
    const listener = vi.fn<DbChangeListener>();
    act(() => {
      result.current!.subscribeDbChanges(listener);
    });

    channel.setState('SUBSCRIBED');
    channel.setState('CHANNEL_ERROR');
    expect(result.current?.status).toBe('disconnected');
    channel.setState('SUBSCRIBED');

    expect(listener.mock.calls.filter(([t]) => t === null)).toHaveLength(2);
  });

  test('db_change の通知を変更されたテーブル名で購読者へ流す', async () => {
    const { result, channel } = await renderJoined();
    const listener = vi.fn<DbChangeListener>();
    act(() => {
      result.current!.subscribeDbChanges(listener);
    });

    channel.broadcast('db_change', { table: 'players' satisfies RealtimeTable, id: 'x' });
    expect(listener).toHaveBeenCalledWith('players');
  });

  test('対象外のテーブル名・形の違う通知は流さない', async () => {
    const { result, channel } = await renderJoined();
    const listener = vi.fn<DbChangeListener>();
    act(() => {
      result.current!.subscribeDbChanges(listener);
    });

    channel.broadcast('db_change', { table: 'users' });
    channel.broadcast('db_change', { table: 123 });
    channel.broadcast('db_change', undefined);
    channel.broadcast('other_event', { table: 'players' });
    expect(listener).not.toHaveBeenCalled();
  });

  test('購読を解除すると以後の通知は届かない', async () => {
    const { result, channel } = await renderJoined();
    const listener = vi.fn<DbChangeListener>();
    let unsubscribe = () => {};
    act(() => {
      unsubscribe = result.current!.subscribeDbChanges(listener);
    });
    unsubscribe();

    channel.broadcast('db_change', { table: 'players' });
    expect(listener).not.toHaveBeenCalled();
  });

  // 仕様（SPEC_01「下書きの共有」）: draft_change は { version } だけを載せ，参加・再接続でも取り直す
  test('draft_change の通知を version で，参加・再接続を null で，下書きの購読者へ流す（形の違う通知は流さない）', async () => {
    const { result, channel } = await renderJoined();
    const listener = vi.fn();
    const dbListener = vi.fn<DbChangeListener>();
    let unsubscribe = () => {};
    act(() => {
      unsubscribe = result.current!.subscribeDraftChanges(listener);
      result.current!.subscribeDbChanges(dbListener);
    });

    channel.broadcast('draft_change', { version: 5, id: 'x' });
    channel.broadcast('draft_change', { version: '6' });
    channel.broadcast('draft_change', undefined);
    channel.broadcast('db_change', { table: 'players' });
    expect(listener.mock.calls).toEqual([[5]]);
    expect(dbListener.mock.calls).toEqual([['players']]);

    channel.setState('SUBSCRIBED');
    channel.setState('CHANNEL_ERROR');
    channel.setState('SUBSCRIBED');
    expect(listener.mock.calls).toEqual([[5], [null], [null]]);

    unsubscribe();
    channel.broadcast('draft_change', { version: 7 });
    expect(listener).toHaveBeenCalledTimes(3);
  });

  test('参加すると自分の在席（userId・名前）を知らせ，updatePresence で画面を足して知らせ直す', async () => {
    const { result, channel } = await renderJoined();
    channel.setState('SUBSCRIBED');
    await waitFor(() => expect(channel.track).toHaveBeenCalled());
    expect(channel.track).toHaveBeenLastCalledWith(
      expect.objectContaining({ userId: 'me', name: '自分' }),
    );

    act(() => result.current!.updatePresence({ path: '/o/x/players' }));
    await waitFor(() =>
      expect(channel.track).toHaveBeenLastCalledWith(
        expect.objectContaining({ userId: 'me', name: '自分', path: '/o/x/players' }),
      ),
    );
  });

  test('updatePresence で userId・名前は書き換えられない', async () => {
    const { result, channel } = await renderJoined();
    channel.setState('SUBSCRIBED');
    act(() => result.current!.updatePresence({ userId: 'other', name: '偽名', path: '/p' }));
    await waitFor(() =>
      expect(channel.track).toHaveBeenLastCalledWith(
        expect.objectContaining({ userId: 'me', name: '自分', path: '/p' }),
      ),
    );
  });

  test('参加前に updatePresence しても送らず，参加したときに最新の在席を送る', async () => {
    const { result, channel } = await renderJoined();
    act(() => result.current!.updatePresence({ path: '/p' }));
    expect(channel.track).not.toHaveBeenCalled();

    channel.setState('SUBSCRIBED');
    await waitFor(() =>
      expect(channel.track).toHaveBeenCalledWith(expect.objectContaining({ path: '/p' })),
    );
  });

  test('Presence の同期で members を更新する（形の違う在席情報は除く）', async () => {
    const { result, channel } = await renderJoined();
    channel.syncPresence({
      me: [{ userId: 'me', name: '自分', path: '/p' }],
      u1: [
        { userId: 'u1', name: '山田', path: '/p' },
        { userId: 'u1', name: '山田', path: '/q' },
      ],
      bad: [{ name: 'IDなし', path: '/p' }],
    });
    expect(result.current?.members).toEqual([
      { userId: 'me', name: '自分', path: '/p' },
      { userId: 'u1', name: '山田', path: '/p' },
      { userId: 'u1', name: '山田', path: '/q' },
    ]);
    expect(result.current?.selfUserId).toBe('me');
  });

  test('アンマウントするとチャンネルを解除する', async () => {
    const { unmount, channel } = await renderJoined();
    unmount();
    expect(removeChannel).toHaveBeenCalledWith(channel);
  });

  test('setAuth の待機中にアンマウントしたらチャンネルを作らない', async () => {
    const auth = deferred();
    setAuthImpl = () => auth.promise;
    const { unmount } = renderHook(() => useRealtime(), { wrapper });
    await waitFor(() => expect(setAuth).toHaveBeenCalled());
    unmount();

    await act(async () => auth.resolve());
    await new Promise((r) => setTimeout(r, 10));
    expect(channels).toHaveLength(0);
  });

  test('作り直すときは古いチャンネルの解除が終わってから新しいチャンネルを作る', async () => {
    const removal = deferred<unknown>();
    removeChannelImpl = () => removal.promise;
    const { unmount } = await renderJoined();
    unmount();

    // 解除が終わる前に再マウント
    renderHook(() => useRealtime(), { wrapper });
    await new Promise((r) => setTimeout(r, 10));
    expect(channels).toHaveLength(1);

    await act(async () => removal.resolve('ok'));
    await waitFor(() => expect(channels).toHaveLength(2));
  });

  test('解除済みの古いチャンネルの状態変化は status に反映しない', async () => {
    const { unmount, channel } = await renderJoined();
    const { result } = renderHook(() => useRealtime(), { wrapper });
    unmount();
    await waitFor(() => expect(channels).toHaveLength(2));
    channels[1].setState('SUBSCRIBED');
    channel.setState('CLOSED');
    expect(result.current?.status).toBe('connected');
  });

  test('Provider の外では useRealtime() は null', () => {
    const { result } = renderHook(() => useRealtime());
    expect(result.current).toBeNull();
  });

  test('子要素をそのまま描画する', async () => {
    const { getByText } = render(
      <RealtimeProvider orgId={ORG} userId="me" displayName="自分">
        <p>中身</p>
      </RealtimeProvider>,
    );
    expect(getByText('中身')).toBeInTheDocument();
    await waitFor(() => expect(channels.length).toBeGreaterThan(0));
  });
});

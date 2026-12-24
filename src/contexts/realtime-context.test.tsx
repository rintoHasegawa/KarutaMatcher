import { act, render, renderHook, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { REALTIME_REFRESH_DEBOUNCE_MS, type RealtimeTable } from '@/constants/realtime';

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
  send = vi.fn<(message: unknown) => Promise<string>>(async () => 'ok');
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
  /** テスト用: サーバーからの system メッセージを流す */
  system(payload: unknown) {
    act(() => {
      for (const h of this.handlers) if (h.type === 'system') h.cb(payload);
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

import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';

import {
  RealtimeProvider,
  useRealtime,
  type DbChangeListener,
  type DraftChangeListener,
  type FormShareListener,
} from './realtime-context';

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
    <RealtimeProvider orgId={ORG} userId="me">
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

  // 仕様（Issue #258）: 編集フォームの入力途中の内容は，画面どうしが form_share で送り合う
  test('form_share の内容をそのまま購読者へ流し，解除すると届かない', async () => {
    const { result, channel } = await renderJoined();
    const listener = vi.fn<FormShareListener>();
    const dbListener = vi.fn<DbChangeListener>();
    let unsubscribe = () => {};
    act(() => {
      unsubscribe = result.current!.subscribeFormShare(listener);
      result.current!.subscribeDbChanges(dbListener);
    });

    channel.broadcast('form_share', { path: '/p' });
    channel.broadcast('form_share', undefined);
    channel.broadcast('db_change', { table: 'players' });
    expect(listener.mock.calls).toEqual([[{ path: '/p' }], [undefined]]);
    expect(dbListener.mock.calls).toEqual([['players']]);

    unsubscribe();
    channel.broadcast('form_share', { path: '/p' });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('sendFormShare は参加している間だけ送る（参加前・切れている間・閉じられた後は送らない）', async () => {
    const { result, channel } = await renderJoined();
    const send = (n: number) => act(() => result.current!.sendFormShare({ n }));
    send(1);
    expect(channel.send).not.toHaveBeenCalled();

    channel.setState('SUBSCRIBED');
    send(2);
    expect(channel.send.mock.calls).toEqual([
      [{ type: 'broadcast', event: 'form_share', payload: { n: 2 } }],
    ]);

    channel.setState('CHANNEL_ERROR');
    send(3);
    expect(channel.send).toHaveBeenCalledTimes(1);

    channel.setState('SUBSCRIBED');
    send(4);
    expect(channel.send).toHaveBeenCalledTimes(2);

    channel.setState('CLOSED');
    send(5);
    expect(channel.send).toHaveBeenCalledTimes(2);
  });

  test('sendFormShare の送信に失敗しても例外を出さず，ログに残す', async () => {
    const { result, channel } = await renderJoined();
    channel.setState('SUBSCRIBED');
    channel.send.mockRejectedValue(new Error('send failed'));
    expect(() => result.current!.sendFormShare({ n: 1 })).not.toThrow();
    await waitFor(() => expect(console.error).toHaveBeenCalled());
  });

  test('参加すると自分の在席（userId．名前は載せない）を知らせ，updatePresence で画面を足して知らせ直す', async () => {
    const { result, channel } = await renderJoined();
    channel.setState('SUBSCRIBED');
    await waitFor(() => expect(channel.track).toHaveBeenCalled());
    expect(channel.track).toHaveBeenLastCalledWith({ userId: 'me', path: null });

    act(() => result.current!.updatePresence({ path: '/o/x/players' }));
    await waitFor(() =>
      expect(channel.track).toHaveBeenLastCalledWith({ userId: 'me', path: '/o/x/players' }),
    );
  });

  test('updatePresence で userId は書き換えられない', async () => {
    const { result, channel } = await renderJoined();
    channel.setState('SUBSCRIBED');
    act(() => result.current!.updatePresence({ userId: 'other', path: '/p' }));
    await waitFor(() =>
      expect(channel.track).toHaveBeenLastCalledWith(
        expect.objectContaining({ userId: 'me', path: '/p' }),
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
      me: [{ userId: 'me', path: '/p' }],
      u1: [
        { userId: 'u1', path: '/p' },
        { userId: 'u1', path: '/q' },
      ],
      bad: [{ path: '/p' }],
    });
    expect(result.current?.members).toEqual([
      { userId: 'me', path: '/p' },
      { userId: 'u1', path: '/p' },
      { userId: 'u1', path: '/q' },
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
      <RealtimeProvider orgId={ORG} userId="me">
        <p>中身</p>
      </RealtimeProvider>,
    );
    expect(getByText('中身')).toBeInTheDocument();
    await waitFor(() => expect(channels.length).toBeGreaterThan(0));
  });
});

// 仕様（SPEC_01「リアルタイム同期」のチャンネル）: 全部取り直しは，参加できたときと，
// DB からの通知の配信が始まったとき（system メッセージの ok）の 2 回通知する（Issue #348）
describe('RealtimeProvider: 通知の配信開始', () => {
  const READY = { extension: 'system', status: 'ok', message: 'ready' };
  const FAILED = { extension: 'system', status: 'error', message: 'replication failed' };

  /** 参加前のチャンネルに，DB の変更と下書きの変更の購読者を 1 つずつ付ける */
  async function renderWithListeners() {
    const hook = await renderJoined();
    const db = vi.fn<DbChangeListener>();
    const draft = vi.fn<DraftChangeListener>();
    act(() => {
      hook.result.current!.subscribeDbChanges(db);
      hook.result.current!.subscribeDraftChanges(draft);
    });
    return { ...hook, db, draft };
  }

  test('配信の開始を知らせてもらう設定（broadcast.replication_ready）で参加する', async () => {
    const { channel } = await renderJoined();
    expect(channel.opts).toMatchObject({
      config: { private: true, broadcast: { replication_ready: true } },
    });
  });

  test('参加できたときに加えて，配信が始まったときにも両方の購読者へ null を通知する', async () => {
    const { result, channel, db, draft } = await renderWithListeners();

    channel.setState('SUBSCRIBED');
    expect(db.mock.calls).toEqual([[null]]);
    expect(draft.mock.calls).toEqual([[null]]);

    channel.system(READY);
    expect(db.mock.calls).toEqual([[null], [null]]);
    expect(draft.mock.calls).toEqual([[null], [null]]);
    expect(result.current?.status).toBe('connected');
  });

  test('切れて参加し直したときも，参加と配信の開始のそれぞれで通知する', async () => {
    const { channel, db, draft } = await renderWithListeners();
    channel.setState('SUBSCRIBED');
    channel.system(READY);
    channel.setState('CHANNEL_ERROR');
    db.mockClear();
    draft.mockClear();

    channel.setState('SUBSCRIBED');
    expect(db.mock.calls).toEqual([[null]]);
    expect(draft.mock.calls).toEqual([[null]]);
    channel.system(READY);
    expect(db.mock.calls).toEqual([[null], [null]]);
    expect(draft.mock.calls).toEqual([[null], [null]]);
  });

  test('知らせが来なくても，参加時の取り直しと以後の変更の通知は動く', async () => {
    const { result, channel, db, draft } = await renderWithListeners();
    channel.setState('SUBSCRIBED');
    channel.broadcast('db_change', { table: 'players' });
    channel.broadcast('draft_change', { version: 3 });

    expect(result.current?.status).toBe('connected');
    expect(db.mock.calls).toEqual([[null], ['players']]);
    expect(draft.mock.calls).toEqual([[null], [3]]);
  });

  test('失敗（error）の知らせでは取り直さず，接続状態も変えず，以後の変更の通知は届く', async () => {
    const { result, channel, db, draft } = await renderWithListeners();
    channel.setState('SUBSCRIBED');
    channel.system(FAILED);

    expect(result.current?.status).toBe('connected');
    expect(db.mock.calls).toEqual([[null]]);
    expect(draft.mock.calls).toEqual([[null]]);
    expect(console.error).toHaveBeenCalledWith(expect.any(String), 'replication failed');

    channel.broadcast('db_change', { table: 'players' });
    channel.broadcast('draft_change', { version: 3 });
    expect(db).toHaveBeenLastCalledWith('players');
    expect(draft).toHaveBeenLastCalledWith(3);
  });

  test.each([
    ['別の拡張の ok', { extension: 'postgres_changes', status: 'ok', message: 'Subscribed' }],
    ['別の拡張の error', { extension: 'postgres_changes', status: 'error', message: 'x' }],
    ['extension の無いもの', { status: 'ok' }],
    ['中身の無いもの', undefined],
  ])('配信の開始と関係のない system メッセージは無視する: %s', async (_name, payload) => {
    const { result, channel, db, draft } = await renderWithListeners();
    channel.setState('SUBSCRIBED');
    channel.system(payload);

    expect(db).toHaveBeenCalledTimes(1);
    expect(draft).toHaveBeenCalledTimes(1);
    expect(result.current?.status).toBe('connected');
    expect(console.error).not.toHaveBeenCalled();
  });

  test('画面を離れた後に届いた知らせは無視する', async () => {
    const { channel, db, draft, unmount } = await renderWithListeners();
    channel.setState('SUBSCRIBED');
    unmount();
    channel.system(READY);
    channel.system(FAILED);

    expect(db).toHaveBeenCalledTimes(1);
    expect(draft).toHaveBeenCalledTimes(1);
    expect(console.error).not.toHaveBeenCalled();
  });

  test('かるた会を切り替えた後は，前の会の知らせを無視し，新しい会の知らせで通知する', async () => {
    const db = vi.fn<DbChangeListener>();
    const draft = vi.fn<DraftChangeListener>();
    let value: ReturnType<typeof useRealtime> = null;
    function Probe() {
      const realtime = useRealtime();
      useEffect(() => {
        value = realtime;
      });
      return null;
    }
    const ui = (orgId: string) => (
      <RealtimeProvider orgId={orgId} userId="me">
        <Probe />
      </RealtimeProvider>
    );
    const { rerender } = render(ui(ORG));
    await waitFor(() => expect(channels).toHaveLength(1));
    act(() => {
      value!.subscribeDbChanges(db);
      value!.subscribeDraftChanges(draft);
    });
    rerender(ui('11111111-2222-4333-8444-555555555555'));
    await waitFor(() => expect(channels).toHaveLength(2));

    channels[0].system(READY);
    expect(db).not.toHaveBeenCalled();
    expect(draft).not.toHaveBeenCalled();

    channels[1].system(READY);
    expect(db.mock.calls).toEqual([[null]]);
    expect(draft.mock.calls).toEqual([[null]]);
  });

  describe('画面の取り直し（useRealtimeRefresh）まで含めた動き', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** saved（保存済みの値）を取り直しで画面に写す，最小の画面 */
    async function renderScreen() {
      const server = { saved: '変更前' };
      const onRefresh = vi.fn();
      const hook = renderHook(
        () => {
          const [shown, setShown] = useState(server.saved);
          useRealtimeRefresh(['players'], () => {
            onRefresh();
            setShown(server.saved);
          });
          return shown;
        },
        { wrapper },
      );
      await waitFor(() => expect(channels).toHaveLength(1));
      vi.useFakeTimers();
      const settle = () => act(() => void vi.advanceTimersByTime(REALTIME_REFRESH_DEBOUNCE_MS));
      return { ...hook, server, onRefresh, settle, channel: channels[0] };
    }

    test('参加時の取り直しが済んだ後，配信が始まる前に保存された変更が，配信の開始で画面に出る', async () => {
      const { result, server, onRefresh, settle, channel } = await renderScreen();
      channel.setState('SUBSCRIBED');
      settle();
      expect(onRefresh).toHaveBeenCalledTimes(1);

      // ほかの人が保存したが，配信が始まる前なので db_change は届かない
      server.saved = '変更後';
      settle();
      expect(result.current).toBe('変更前');

      channel.system(READY);
      settle();
      expect(onRefresh).toHaveBeenCalledTimes(2);
      expect(result.current).toBe('変更後');
    });

    test('参加し直したときも，配信が始まる前に保存された変更が配信の開始で画面に出る', async () => {
      const { result, server, settle, channel } = await renderScreen();
      channel.setState('SUBSCRIBED');
      channel.system(READY);
      settle();
      channel.setState('CHANNEL_ERROR');
      channel.setState('SUBSCRIBED');
      settle();

      server.saved = '変更後';
      settle();
      expect(result.current).toBe('変更前');

      channel.system(READY);
      settle();
      expect(result.current).toBe('変更後');
    });
  });
});

/** 偽のタイマーを使うテストの共通部品（待ち時間は実際には待たない） */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** 会を切り替えられる画面を開く（最初のチャンネルを作り終えるまで進める） */
async function renderSwitchable() {
  const ctx: { current: ReturnType<typeof useRealtime> } = { current: null };
  function Probe() {
    const value = useRealtime();
    useEffect(() => {
      ctx.current = value;
    });
    return null;
  }
  const ui = (orgId: string) => (
    <RealtimeProvider orgId={orgId} userId="me">
      <Probe />
    </RealtimeProvider>
  );
  const view = render(ui(ORG));
  await advance(0);
  expect(channels).toHaveLength(1);
  return {
    ctx,
    unmount: view.unmount,
    switchOrg: async (orgId: string) => {
      view.rerender(ui(orgId));
      await advance(0);
    },
  };
}

const OTHER_ORG = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e';

// 仕様（SPEC_01「在席表示」）: 送るのは 30 秒に 4 回まで．参加し直したときの送信も数える（Issue #369）
describe('RealtimeProvider: 在席の送信の上限', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const sentPaths = (ch: FakeChannel) =>
    ch.track.mock.calls.map(([meta]) => (meta as { path: string | null }).path);

  test('続けて updatePresence しても送るのは 4 回までで，30 秒後に最後の内容を 1 回だけ送る', async () => {
    const { ctx } = await renderSwitchable();
    channels[0].setState('SUBSCRIBED');
    for (let i = 1; i <= 8; i++) act(() => ctx.current!.updatePresence({ path: `/p${i}` }));
    expect(sentPaths(channels[0])).toEqual([null, '/p1', '/p2', '/p3']);

    await advance(29_999);
    expect(channels[0].track).toHaveBeenCalledTimes(4);
    await advance(1);
    expect(sentPaths(channels[0])).toEqual([null, '/p1', '/p2', '/p3', '/p8']);
    await advance(120_000);
    expect(channels[0].track).toHaveBeenCalledTimes(5);
  });

  test('参加し直したときの送信も回数に数え，送れるようになったら新しいチャンネルで最後の内容を送る', async () => {
    const { ctx } = await renderSwitchable();
    channels[0].setState('SUBSCRIBED');
    for (let i = 1; i <= 3; i++) act(() => ctx.current!.updatePresence({ path: `/p${i}` }));
    channels[0].setState('CLOSED');
    await advance(1_000);
    channels[1].setState('SUBSCRIBED');
    act(() => ctx.current!.updatePresence({ path: '/last' }));
    expect(channels[1].track).not.toHaveBeenCalled();

    await advance(28_999);
    expect(channels[1].track).not.toHaveBeenCalled();
    await advance(1);
    expect(sentPaths(channels[1])).toEqual(['/last']);
    expect(channels[0].track).toHaveBeenCalledTimes(4);
  });

  test('画面を離れたら，待っている送信をしない', async () => {
    const { ctx, unmount } = await renderSwitchable();
    channels[0].setState('SUBSCRIBED');
    for (let i = 1; i <= 5; i++) act(() => ctx.current!.updatePresence({ path: `/p${i}` }));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await advance(60_000);
    expect(channels[0].track).toHaveBeenCalledTimes(4);
  });
});

// 仕様（SPEC_01「チャンネル」）: サーバーに閉じられたら 1・5・15・以後 30 秒ごとの間隔で参加し直す（Issue #369）
describe('RealtimeProvider: サーバーに閉じられたときの参加し直し', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 最後のチャンネルが閉じられてから，ちょうど ms 後に次のチャンネルを作ることを確かめる */
  async function expectRejoinAfter(ms: number) {
    const count = channels.length;
    channels[count - 1].setState('CLOSED');
    await advance(ms - 1);
    expect(channels).toHaveLength(count);
    await advance(1);
    expect(channels).toHaveLength(count + 1);
  }

  test('閉じられて 1 秒後に，setAuth を通って新しいチャンネルに参加し，つながるまで disconnected のままにする', async () => {
    const { ctx } = await renderSwitchable();
    const db = vi.fn<DbChangeListener>();
    const draft = vi.fn<DraftChangeListener>();
    act(() => {
      ctx.current!.subscribeDbChanges(db);
      ctx.current!.subscribeDraftChanges(draft);
    });
    channels[0].setState('SUBSCRIBED');
    db.mockClear();
    draft.mockClear();
    order = [];
    const auth = deferred();
    setAuthImpl = () => auth.promise;

    channels[0].setState('CLOSED');
    expect(ctx.current?.status).toBe('disconnected');
    await advance(999);
    expect(order).toEqual([]);
    await advance(1);
    expect(order).toEqual(['setAuth:start']);
    expect(ctx.current?.status).toBe('disconnected');

    await act(async () => auth.resolve());
    await advance(0);
    expect(order).toEqual(['setAuth:start', 'setAuth:done', 'channel', 'subscribe']);
    expect(channels).toHaveLength(2);
    expect(channels[1].topic).toBe(`org:${ORG}`);
    expect(channels[1].opts).toEqual(channels[0].opts);
    expect(ctx.current?.status).toBe('disconnected');
    expect(db).not.toHaveBeenCalled();

    channels[1].setState('SUBSCRIBED');
    expect(ctx.current?.status).toBe('connected');
    expect(db.mock.calls).toEqual([[null]]);
    expect(draft.mock.calls).toEqual([[null]]);
    channels[1].broadcast('db_change', { table: 'players' });
    expect(db).toHaveBeenLastCalledWith('players');
  });

  test('つながらないまま続けて閉じられると，1・5・15・30・30 秒の間隔で参加し直す', async () => {
    await renderSwitchable();
    for (const ms of [1_000, 5_000, 15_000, 30_000, 30_000]) await expectRejoinAfter(ms);
  });

  test('60 秒以上つながった後に閉じられたら 1 秒に戻り，60 秒未満なら戻らない', async () => {
    await renderSwitchable();
    await expectRejoinAfter(1_000);

    channels[1].setState('SUBSCRIBED');
    await advance(59_999);
    await expectRejoinAfter(5_000);

    channels[2].setState('SUBSCRIBED');
    await advance(60_000);
    await expectRejoinAfter(1_000);
    await expectRejoinAfter(5_000);
  });

  test('画面を離れた後に届いた CLOSED では参加し直さない', async () => {
    const { unmount } = await renderSwitchable();
    channels[0].setState('SUBSCRIBED');
    unmount();
    channels[0].setState('CLOSED');
    await advance(60_000);
    expect(channels).toHaveLength(1);
  });

  test('参加し直すのを待っている間に画面を離れたら，参加し直さない', async () => {
    const { unmount } = await renderSwitchable();
    channels[0].setState('CLOSED');
    await advance(500);
    setAuth.mockClear();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await advance(60_000);
    expect(setAuth).not.toHaveBeenCalled();
    expect(channels).toHaveLength(1);
  });

  test('会を切り替えた後は，前の会に参加し直さない（切り替えの後の CLOSED・待っている間の切り替え）', async () => {
    const { ctx, switchOrg } = await renderSwitchable();
    await switchOrg(OTHER_ORG);
    channels[1].setState('SUBSCRIBED');
    // 前の会のチャンネルの CLOSED が遅れて届いても，新しい会の接続と在席の送信に影響しない
    channels[0].setState('CLOSED');
    expect(ctx.current?.status).toBe('connected');
    act(() => ctx.current!.updatePresence({ path: '/new' }));
    expect(channels[1].track).toHaveBeenLastCalledWith({ userId: 'me', path: '/new' });
    await advance(60_000);
    expect(channels.map((c) => c.topic)).toEqual([`org:${ORG}`, `org:${OTHER_ORG}`]);
    expect(ctx.current?.status).toBe('connected');

    channels[1].setState('CLOSED');
    await advance(500);
    await switchOrg(ORG);
    await advance(60_000);
    expect(channels.map((c) => c.topic)).toEqual([`org:${ORG}`, `org:${OTHER_ORG}`, `org:${ORG}`]);
  });

  test('作り直した後に届いた古いチャンネルの状態変化は無視する', async () => {
    const { ctx } = await renderSwitchable();
    channels[0].setState('CLOSED');
    await advance(1_000);

    channels[0].setState('SUBSCRIBED');
    expect(ctx.current?.status).toBe('disconnected');
    expect(channels[0].track).not.toHaveBeenCalled();

    channels[1].setState('SUBSCRIBED');
    channels[0].setState('CHANNEL_ERROR');
    channels[0].setState('CLOSED');
    expect(ctx.current?.status).toBe('connected');
    await advance(60_000);
    expect(channels).toHaveLength(2);
  });

  test.each(['CHANNEL_ERROR', 'TIMED_OUT'])(
    '%s では自分では作り直さず，supabase-js の再参加で同じチャンネルがつながる',
    async (state) => {
      const { ctx } = await renderSwitchable();
      channels[0].setState('SUBSCRIBED');
      channels[0].setState(state);
      expect(ctx.current?.status).toBe('disconnected');
      await advance(120_000);
      expect(channels).toHaveLength(1);

      channels[0].setState('SUBSCRIBED');
      expect(ctx.current?.status).toBe('connected');
    },
  );
});

'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel, RealtimeSystemPayload } from '@supabase/supabase-js';

import { AUDIT_TABLES } from '@/constants/audit';
import {
  DB_CHANGE_EVENT,
  DRAFT_CHANGE_EVENT,
  FORM_SHARE_EVENT,
  orgChannelTopic,
  PRESENCE_SEND_LIMIT,
  REALTIME_REJOIN_DELAYS_MS,
  REALTIME_STABLE_MS,
  type RealtimeTable,
} from '@/constants/realtime';
import { createClient } from '@/lib/supabase/client';
import { createThrottledSender } from '@/utils/throttled-sender';

/**
 * 1 つのタブが Presence で知らせる在席情報．
 * 「どの入力欄を入力中か」は載せない．Presence の更新は 1 つの接続につき 30 秒に 5 回までで，
 * 超えるとチャンネルが閉じられるため，入力途中の内容と一緒に Broadcast（FORM_SHARE_EVENT）で送る．
 * 読み取った在席情報には，知らせるたびに変わる presence_ref（supabase-js が付ける）も入る．
 * 名前は載せない（送る側が自由に書けて他の人を名乗れるため．受け取った側が userId から useMemberNames で引く）
 */
export type PresenceMeta = {
  userId: string;
  /** 開いている画面のパス（クエリは含まない） */
  path: string | null;
  [key: string]: unknown;
};

/**
 * DB の変更の通知を受け取る関数．
 * table が null のときは「接続が切れていた間・通知の配信が始まるまでの間の変更を取りこぼした可能性がある」ことを表す（全部取り直す）
 */
export type DbChangeListener = (table: RealtimeTable | null) => void;

/**
 * 対戦決定の下書きの変更の通知を受け取る関数（version は変更後の下書きの版）．
 * version が null のときは「接続が切れていた間・通知の配信が始まるまでの間の変更を取りこぼした可能性がある」ことを表す（取り直す）
 */
export type DraftChangeListener = (version: number | null) => void;

/**
 * ほかの利用者の画面が送った，編集フォームの入力途中の内容を受け取る関数．
 * 送る側が自由に書ける内容なので，受け取った側で形を検証する
 */
export type FormShareListener = (payload: unknown) => void;

/** Realtime チャンネルの接続状態 */
export type RealtimeStatus = 'connecting' | 'connected' | 'disconnected';

type RealtimeContextValue = {
  status: RealtimeStatus;
  /** 同じかるた会のチャンネルにいる全タブの在席情報（自分のタブを含む） */
  members: PresenceMeta[];
  /** 自分の在席情報を部分的に更新して知らせる（続けて呼ぶと，送信の上限を超えないよう最後の内容だけを後で送る） */
  updatePresence: (patch: Partial<PresenceMeta>) => void;
  /** DB の変更の通知を購読する（戻り値で解除） */
  subscribeDbChanges: (listener: DbChangeListener) => () => void;
  /** 対戦決定の下書きの変更の通知を購読する（戻り値で解除） */
  subscribeDraftChanges: (listener: DraftChangeListener) => () => void;
  /** 編集フォームの入力途中の内容を，同じかるた会の他の画面へ送る（接続していなければ何もしない） */
  sendFormShare: (payload: Record<string, unknown>) => void;
  /** 編集フォームの入力途中の内容を購読する（戻り値で解除．自分のタブが送ったものは届かない） */
  subscribeFormShare: (listener: FormShareListener) => () => void;
  /** 自分のユーザー ID（在席一覧から自分を除くため） */
  selfUserId: string;
};

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

/**
 * 解除中のチャンネルの後始末を待つための Promise．
 * supabase-js は同じトピックのチャンネルが残っていると channel() で既存のもの（購読済み）を返すため，
 * StrictMode の「実行 → クリーンアップ → 再実行」や画面の再マウントで，解除が終わる前の古いチャンネルに
 * 購読を重ねてしまう．新しく作る前に解除の完了を待つ
 */
let pendingRemoval: Promise<unknown> = Promise.resolve();

function isRealtimeTable(value: unknown): value is RealtimeTable {
  return typeof value === 'string' && (AUDIT_TABLES as readonly string[]).includes(value);
}

function readPresenceMembers(channel: RealtimeChannel): PresenceMeta[] {
  const state = channel.presenceState<PresenceMeta>();
  return Object.values(state)
    .flat()
    .filter((meta) => typeof meta.userId === 'string');
}

/**
 * かるた会ごとの Realtime チャンネル（private．同じ会のメンバーだけが参加できる）に 1 本だけ接続し，
 * DB の変更の通知・対戦決定の下書きの変更の通知と在席（Presence）を配下の画面へ供給する．
 * 編集フォームの入力途中の内容（入力欄単位の共有）も，このチャンネルで画面どうしが送り合う
 */
export function RealtimeProvider({
  orgId,
  userId,
  children,
}: {
  orgId: string;
  userId: string;
  children: React.ReactNode;
}) {
  const [status, setStatus] = useState<RealtimeStatus>('connecting');
  const [members, setMembers] = useState<PresenceMeta[]>([]);
  const listenersRef = useRef(new Set<DbChangeListener>());
  const draftListenersRef = useRef(new Set<DraftChangeListener>());
  const formShareListenersRef = useRef(new Set<FormShareListener>());
  const channelRef = useRef<RealtimeChannel | null>(null);
  const joinedRef = useRef(false);
  const presenceRef = useRef<PresenceMeta>({ userId, path: null });
  const presenceSenderRef = useRef<ReturnType<typeof createThrottledSender> | null>(null);

  // ユーザーは在席情報の土台なので，変わったら差し替える（path 等の他の項目は残す）
  useEffect(() => {
    presenceRef.current = { ...presenceRef.current, userId };
  }, [userId]);

  const notify = useCallback((table: RealtimeTable | null) => {
    for (const listener of listenersRef.current) listener(table);
  }, []);

  const notifyDraft = useCallback((version: number | null) => {
    for (const listener of draftListenersRef.current) listener(version);
  }, []);

  /** 取りこぼしたかもしれない変更を補うため，購読している画面に全部取り直させる */
  const refetchAll = useCallback(() => {
    notify(null);
    notifyDraft(null);
  }, [notify, notifyDraft]);

  const track = useCallback(() => {
    presenceSenderRef.current ??= createThrottledSender(() => {
      const channel = channelRef.current;
      // 参加していなければ送らない（参加したときに最新の在席を送る）
      if (!channel || !joinedRef.current) return false;
      channel.track(presenceRef.current).catch((err: unknown) => {
        console.error('Failed to track realtime presence:', err);
      });
      return true;
    }, PRESENCE_SEND_LIMIT);
    presenceSenderRef.current.request();
  }, []);

  useEffect(() => {
    const supabase = createClient();
    const topic = orgChannelTopic(orgId);
    let disposed = false;
    let channel: RealtimeChannel | null = null;
    let joinedAt: number | null = null;
    let closedCount = 0;
    let rejoinTimer: ReturnType<typeof setTimeout> | undefined;

    /** サーバーにチャンネルを閉じられたとき，間隔を空けて参加し直す（supabase-js は閉じられたチャンネルをつなぎ直さない） */
    function scheduleRejoin() {
      channel = null;
      channelRef.current = null;
      if (joinedAt !== null && Date.now() - joinedAt >= REALTIME_STABLE_MS) closedCount = 0;
      joinedAt = null;
      const delay = REALTIME_REJOIN_DELAYS_MS[Math.min(closedCount, REALTIME_REJOIN_DELAYS_MS.length - 1)];
      closedCount += 1;
      clearTimeout(rejoinTimer);
      rejoinTimer = setTimeout(() => void connect(), delay);
    }

    async function connect() {
      await pendingRemoval;
      if (disposed) return;
      // 参加し直すときは，つながるまで「切れている」の表示のままにする
      if (closedCount === 0) setStatus('connecting');
      // 画面を直接開いた・再読み込みした直後は，ブラウザのクライアントが Cookie からセッションを読み込んで
      // Realtime にトークンを渡し終える前に参加しうる．トークンなし（anon）で参加すると private チャンネルの
      // RLS で拒否され，参加し直すまでの通知を失うため，参加の前にトークンを渡し終えておく
      // 引数なしの setAuth は supabase-js の accessToken コールバック（getSession．セッションの読み込み完了を待つ）で
      // トークンを取るため，以後のトークン更新もコールバック経由のまま保たれる
      try {
        await supabase.realtime.setAuth();
      } catch (err) {
        console.error('Failed to set realtime auth:', err);
      }
      if (disposed) return;
      channel = supabase.channel(topic, {
        config: {
          private: true,
          presence: { key: userId, enabled: true },
          // DB からの通知の配信が始まったことを system イベントで知らせてもらう
          broadcast: { replication_ready: true },
        },
      });
      channelRef.current = channel;
      const current = channel;
      current
        .on('broadcast', { event: DB_CHANGE_EVENT }, ({ payload }) => {
          const table: unknown = (payload as Record<string, unknown> | undefined)?.table;
          if (isRealtimeTable(table)) notify(table);
        })
        .on('broadcast', { event: DRAFT_CHANGE_EVENT }, ({ payload }) => {
          const version: unknown = (payload as Record<string, unknown> | undefined)?.version;
          if (typeof version === 'number') notifyDraft(version);
        })
        .on('broadcast', { event: FORM_SHARE_EVENT }, ({ payload }) => {
          for (const listener of formShareListenersRef.current) listener(payload);
        })
        .on('presence', { event: 'sync' }, () => {
          setMembers(readPresenceMembers(current));
        })
        .on('system', {}, (payload: Partial<RealtimeSystemPayload> | undefined) => {
          if (disposed || payload?.extension !== 'system') return;
          if (payload.status === 'ok') {
            // 参加できても配信はまだ始まっていないことがあり，始まる前の変更の通知は二度と届かない．
            // 参加時の取り直しから配信が始まるまでの間の変更を補うため，もう一度全部取り直させる
            refetchAll();
          } else {
            console.error('Realtime replication is not ready:', payload.message);
          }
        })
        .subscribe((state, err) => {
          if (disposed || channel !== current) return;
          if (state === 'SUBSCRIBED') {
            joinedRef.current = true;
            joinedAt = Date.now();
            setStatus('connected');
            // 画面の初回の取得から参加までの間・切れていた間の変更を取りこぼしているかもしれないので，
            // 参加のたびに（初回も）全部取り直させる
            refetchAll();
            // 再接続でサーバー側の在席は消えているため，参加のたびに知らせ直す
            track();
            return;
          }
          joinedRef.current = false;
          setStatus('disconnected');
          if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
            console.error(`Realtime channel ${state}:`, err);
          }
          if (state === 'CLOSED') scheduleRejoin();
        });
    }

    void connect();

    return () => {
      disposed = true;
      clearTimeout(rejoinTimer);
      presenceSenderRef.current?.cancel();
      joinedRef.current = false;
      if (channel) {
        if (channelRef.current === channel) channelRef.current = null;
        pendingRemoval = supabase.removeChannel(channel).catch((err: unknown) => {
          console.error('Failed to remove realtime channel:', err);
        });
      }
      setMembers([]);
    };
  }, [orgId, userId, notify, notifyDraft, refetchAll, track]);

  const updatePresence = useCallback(
    (patch: Partial<PresenceMeta>) => {
      presenceRef.current = { ...presenceRef.current, ...patch, userId };
      track();
    },
    [track, userId],
  );

  const subscribeDbChanges = useCallback((listener: DbChangeListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const subscribeDraftChanges = useCallback((listener: DraftChangeListener) => {
    draftListenersRef.current.add(listener);
    return () => {
      draftListenersRef.current.delete(listener);
    };
  }, []);

  const sendFormShare = useCallback((payload: Record<string, unknown>) => {
    const channel = channelRef.current;
    // 参加していない間に送ると supabase-js が REST API での送信に切り替えるため，送らない
    // （入力途中の内容は，参加し直したときに画面が全部送り直す）
    if (!channel || !joinedRef.current) return;
    void (async () => {
      try {
        await channel.send({ type: 'broadcast', event: FORM_SHARE_EVENT, payload });
      } catch (err) {
        console.error('Failed to share form input:', err);
      }
    })();
  }, []);

  const subscribeFormShare = useCallback((listener: FormShareListener) => {
    formShareListenersRef.current.add(listener);
    return () => {
      formShareListenersRef.current.delete(listener);
    };
  }, []);

  const value = useMemo(
    () => ({
      status,
      members,
      updatePresence,
      subscribeDbChanges,
      subscribeDraftChanges,
      sendFormShare,
      subscribeFormShare,
      selfUserId: userId,
    }),
    [
      status,
      members,
      updatePresence,
      subscribeDbChanges,
      subscribeDraftChanges,
      sendFormShare,
      subscribeFormShare,
      userId,
    ],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

/**
 * Realtime のチャンネルを取得する．RealtimeProvider の外（単体テスト・かるた会スコープ外の画面）では null を返し，
 * 呼び出し側はリアルタイム反映なしで動く
 */
export function useRealtime(): RealtimeContextValue | null {
  return useContext(RealtimeContext);
}

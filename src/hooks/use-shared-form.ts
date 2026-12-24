'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useRealtime, type PresenceMeta } from '@/contexts/realtime-context';
import { FORM_SHARE_CONFIRM_MS, FORM_SHARE_RESEND_DELAY_MS } from '@/constants/realtime';
import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { useMemberNames } from '@/hooks/use-member-names';
import { estimateServerTime } from '@/lib/api/server-clock';
import {
  createSharedFormStore,
  isDirtyEntry,
  readSharedValue,
  type SharedEntry,
  type SharedFormStoreOptions,
} from '@/utils/shared-form-store';

type UseSharedFormParams = {
  /**
   * 共有する画面のパス（在席情報のパスと同じ形: orgPath(orgId, ...)）．同じパスを開いている人と共有する．
   * null なら共有しない（保存時の衝突の検知などは同じように使える）
   */
  path: string | null;
  /** 見るだけの利用者（viewer）は true．届いた内容は表示するが，送らない（送っても DB の権限で拒否される） */
  readOnly?: boolean;
  /** 値の検証・比べ方（コンポーネントの外で定義した，変わらないものを渡す） */
  options: SharedFormStoreOptions;
};

/** 日本語入力の変換の開始・終了を伝えるハンドラー（入力欄にそのまま渡す） */
export type CompositionHandlers = { onCompositionStart: () => void; onCompositionEnd: () => void };

export type SharedForm = ReturnType<typeof useSharedForm>;

/** 在席情報が知らせ直されるたびに変わる番号（supabase-js が付ける） */
function presenceRef(meta: PresenceMeta): string {
  return typeof meta.presence_ref === 'string' ? meta.presence_ref : '';
}

/**
 * 編集フォームの入力途中の内容を，同じ画面を開いている人と入力欄単位で共有する（Issue #258）．
 * 保存済みの値を取得したら store.setSaved に渡し，入力は setValue，保存の前後は store の
 * collectDirty・expectedValue・markSaved・markConflicts を使う．
 * RealtimeProvider の外（単体テスト等）では，共有せずにこの画面だけの入力として動く
 */
export function useSharedForm({ path, readOnly = false, options }: UseSharedFormParams) {
  const realtime = useRealtime();
  const sendFormShare = realtime?.sendFormShare;
  const subscribeFormShare = realtime?.subscribeFormShare;
  const members = realtime?.members;
  const selfUserId = realtime?.selfUserId;
  const [store] = useState(() => createSharedFormStore({ now: estimateServerTime, ...options }));
  const [snapshot, setSnapshot] = useState(() => store.getSnapshot());

  useEffect(() => store.subscribe(setSnapshot), [store]);

  useEffect(() => {
    store.open(path);
  }, [store, path]);

  useEffect(() => {
    if (path === null || !subscribeFormShare) return;
    return subscribeFormShare(store.receive);
  }, [store, path, subscribeFormShare]);

  const canSend =
    path !== null && !readOnly && selfUserId !== undefined && sendFormShare !== undefined;
  useEffect(() => {
    if (!canSend) return;
    return store.connect({ userId: selfUserId, send: sendFormShare });
  }, [store, canSend, selfUserId, sendFormShare]);

  // 後から開いた人・接続し直した人は，それまでの入力を受け取っていない．在席情報に新しい番号が現れたら，
  // 今の内容を全部送る（自分が接続し直したときも自分の番号が変わるため，切れていた間の自分の入力も届く）．
  // 見るだけの利用者は「送ってほしい」と頼めないため，頼まれるのを待たず，在席を見て送る．
  // 人の出入りがあったら少し後にも送り直す．それでも残った人から届かなかった入力は，もうだれも持っていないとみなせる
  const knownRefsRef = useRef<ReadonlySet<string>>(new Set());
  const timersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
  }, [path]);
  useEffect(() => {
    const refs = new Set((members ?? []).filter((m) => m.path === path).map(presenceRef));
    const hasNew = [...refs].some((ref) => ref !== '' && !knownRefsRef.current.has(ref));
    const hasLeft = [...knownRefsRef.current].some((ref) => ref !== '' && !refs.has(ref));
    knownRefsRef.current = refs;
    if (!hasNew && !hasLeft) return;
    const runLater = (action: () => void, delay: number) => {
      const timer = setTimeout(() => {
        timersRef.current.delete(timer);
        action();
      }, delay);
      timersRef.current.add(timer);
    };
    if (canSend) {
      if (hasNew) store.sendAll();
      runLater(() => store.sendAll(), FORM_SHARE_RESEND_DELAY_MS);
      // 離れた人の新しい入力が残っている間は，残った人の古い入力が受け取られない．片付いた頃にもう一度送る
      runLater(() => store.sendAll(), FORM_SHARE_CONFIRM_MS + FORM_SHARE_RESEND_DELAY_MS);
    }
    if (!hasLeft) return;
    // 離れた知らせの前後に届いた入力は，離れた本人が最後に送ったものかもしれないため，確かめられたことにしない．
    // 残った人が送り直す時刻（FORM_SHARE_RESEND_DELAY_MS 後）より前で区切る
    const confirmedSince = performance.now() + FORM_SHARE_RESEND_DELAY_MS / 2;
    runLater(() => store.dropUnconfirmed(confirmedSince, readOnly), FORM_SHARE_CONFIRM_MS);
  }, [store, members, path, canSend, readOnly]);

  const presentUserIds = useMemo(() => {
    const ids = new Set<string>();
    let selfTabs = 0;
    for (const meta of members ?? []) {
      if (path === null || meta.path !== path) continue;
      if (meta.userId !== selfUserId) ids.add(meta.userId);
      else selfTabs += 1;
    }
    // 自分が別のタブでも同じ画面を開いているとき
    if (selfUserId !== undefined && selfTabs > 1) ids.add(selfUserId);
    return ids;
  }, [members, path, selfUserId]);
  const memberNames = useMemberNames(presentUserIds.size > 0);

  const setValue = store.setValue;
  const valueOf = useCallback((key: string) => readSharedValue(snapshot, key), [snapshot]);

  /** 「○○さんが入力中」の文言（誰も入力していなければ null．同じ画面にいない人・名前の分からない人は出さない） */
  const typingLabel = useCallback(
    (key: string): string | null => {
      const names = (snapshot.typing.get(key) ?? [])
        .filter((id) => id !== selfUserId && presentUserIds.has(id))
        .flatMap((id) => memberNames.get(id) ?? [])
        .map((name) => `${name}さん`);
      return names.length > 0 ? `${names.join('，')}が入力中` : null;
    },
    [snapshot, selfUserId, presentUserIds, memberNames],
  );

  /**
   * 破棄してよい入力か．最後に自分が入力した欄と，入力した人がもうこの画面にいない欄
   * （残すと，誰も破棄できなくなるため）．ほかの人が入力中の欄は，自分の「破棄」で消さない
   */
  const isDiscardable = useCallback(
    (entry: SharedEntry) => entry.c === store.clientId || !presentUserIds.has(entry.u),
    [store, presentUserIds],
  );

  /** 離れる・切り替えると失われる，未保存の入力があるか */
  const hasDiscardable = useCallback(
    (matchesKey: (key: string) => boolean = () => true) =>
      [...snapshot.entries].some(
        ([key, entry]) => matchesKey(key) && isDirtyEntry(entry) && isDiscardable(entry),
      ),
    [snapshot, isDiscardable],
  );

  const discard = useCallback(
    (matchesKey: (key: string) => boolean = () => true) => {
      store.discard(
        [...store.getSnapshot().entries]
          .filter(([key, entry]) => matchesKey(key) && isDiscardable(entry))
          .map(([key]) => key),
      );
    },
    [store, isDiscardable],
  );

  const compositionHandlers = useCallback(
    (key: string): CompositionHandlers => ({
      onCompositionStart: () => store.startComposition(key),
      onCompositionEnd: () => store.endComposition(key),
    }),
    [store],
  );

  return {
    store,
    snapshot,
    valueOf,
    setValue,
    typingLabel,
    hasDiscardable,
    discard,
    compositionHandlers,
    /** 自分の入力が，相手に届かないまま相手の入力に置き換わったことの知らせ（無ければ null） */
    overwrittenNotice: snapshot.overwritten.size > 0 ? EDIT_CONFLICT_MESSAGES.overwritten : null,
  };
}

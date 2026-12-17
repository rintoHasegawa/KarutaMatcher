'use client';

import { useEffect, useRef } from 'react';

import { REALTIME_REFRESH_DEBOUNCE_MS, type RealtimeTable } from '@/constants/realtime';
import { useRealtime } from '@/contexts/realtime-context';

/**
 * 同じかるた会の誰か（別のタブの自分を含む）が指定したテーブルを変更したら onRefresh を呼ぶ．
 * 1 回の保存で複数のテーブルの通知が続けて届くため，少し待ってまとめて 1 回だけ呼ぶ．
 * 接続が切れていた間の変更を取りこぼした可能性があるとき（再接続）も呼ぶ．
 * RealtimeProvider の外では何もしない
 * @param tables - 画面の表示に使っているテーブル（変更履歴に記録されるテーブル名）
 * @param onRefresh - 表示を取り直す関数（読み込み中の表示を出さずに取り直すこと）
 */
export function useRealtimeRefresh(tables: readonly RealtimeTable[], onRefresh: () => void): void {
  const realtime = useRealtime();
  const subscribeDbChanges = realtime?.subscribeDbChanges;
  const onRefreshRef = useRef(onRefresh);
  // 配列の中身で購読し直しを判定する（呼び出し側で毎回新しい配列を渡しても購読し直さない）
  const tablesKey = [...tables].sort().join(',');

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    if (!subscribeDbChanges) return;
    const watched = new Set(tablesKey.split(','));
    let timer: ReturnType<typeof setTimeout> | null = null;

    const unsubscribe = subscribeDbChanges((table) => {
      if (table !== null && !watched.has(table)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onRefreshRef.current();
      }, REALTIME_REFRESH_DEBOUNCE_MS);
    });

    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [subscribeDbChanges, tablesKey]);
}

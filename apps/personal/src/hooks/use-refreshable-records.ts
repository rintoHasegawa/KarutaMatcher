'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { REFRESH_AFTER_MS } from '@personal/constants/records';
import { ROUTES } from '@personal/constants/routes';
import { fetchRecords } from '@personal/lib/fetch-records';
import type { PersonalRecords } from '@personal/types/records';

/**
 * 記録と，その読み直し．読み直せなかったときは，前の記録を残したまま refreshFailed で知らせる．
 * ホーム画面から開いたアプリは閉じずに使い続けられるため，画面に戻ってきたときにも，
 * 前の読み込みから時間が過ぎていれば読み直す．失敗した後は，通信が戻ったときにも読み直す
 * @param initialRecords - ページを開いたときにサーバーで読んだ記録
 */
export function useRefreshableRecords(initialRecords: PersonalRecords) {
  const [records, setRecords] = useState(initialRecords);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const { userId } = initialRecords;
  const inFlightRef = useRef(false);
  const lastLoadedRef = useRef(0);

  const refresh = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setRefreshing(true);
    const result = await fetchRecords();
    inFlightRef.current = false;
    setRefreshing(false);

    switch (result.status) {
      case 'ok':
        // 別のタブで別の人がログインし直した．前の人の検索や表示の状態を残さない
        if (result.records.userId !== userId) {
          window.location.reload();
          return;
        }
        lastLoadedRef.current = Date.now();
        setRecords(result.records);
        setRefreshFailed(false);
        return;
      case 'error':
        setRefreshFailed(true);
        return;
      // 今は見てよい記録が無い．サーバーから応答が来た直後なので，ページごと移っても圏外にはならない
      case 'signed-out':
        window.location.assign(ROUTES.login);
        return;
      case 'not-linked':
        window.location.reload();
    }
  }, [userId]);

  useEffect(() => {
    lastLoadedRef.current = Date.now();
    function handleVisibilityChange() {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastLoadedRef.current >= REFRESH_AFTER_MS) void refresh();
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [refresh]);

  useEffect(() => {
    if (!refreshFailed) return;
    const handleOnline = () => void refresh();
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [refreshFailed, refresh]);

  return { records, refresh, refreshing, refreshFailed };
}

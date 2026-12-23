'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { apiFetch } from '@/lib/api/client';

import { useRealtimeRefresh } from './use-realtime-refresh';

const EMPTY: ReadonlyMap<string, string> = new Map();

/**
 * 同じかるた会のメンバーの「利用者 ID → 名前」の対応を返す．
 * 名前は送られてきた在席情報の値を信用せず，サーバーが選手との結びつきから決めたものを使う．
 * 結びつけや選手名が変わったら取り直す．読み込み前・取得に失敗したときは空（前に取れていればその値）
 * @param enabled - 名前が必要か（他に誰も開いていないときに問い合わせないため）
 */
export function useMemberNames(enabled: boolean): ReadonlyMap<string, string> {
  const [names, setNames] = useState(EMPTY);
  const latestRequestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestRequestRef.current;
    try {
      const res = await apiFetch('/api/members/names');
      if (!res.ok) throw new Error(`status ${res.status}`);
      const body = (await res.json()) as Record<string, string>;
      // 続けて取り直したとき，遅れて届いた古い応答で上書きしない
      if (request === latestRequestRef.current) setNames(new Map(Object.entries(body)));
    } catch (err) {
      console.error('Failed to fetch member names:', err);
    }
  }, []);

  useEffect(() => {
    if (enabled) void Promise.resolve().then(load);
  }, [enabled, load]);

  useRealtimeRefresh(['memberships', 'players'], () => {
    if (enabled) void load();
  });

  return names;
}

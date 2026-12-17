'use client';

import { useEffect, useMemo } from 'react';

import { useRealtime, type PresenceMeta } from '@/contexts/realtime-context';

/**
 * 自分が path の画面を開いていることを同じかるた会のメンバーに知らせ，
 * 同じ画面を開いている他のメンバー（自分以外．同じ人の複数タブは 1 人にまとめる）を返す．
 * RealtimeProvider の外では空配列を返す
 * @param path - 画面のパス（クエリは含めない）．null なら画面を知らせない
 */
export function usePagePresence(path: string | null): PresenceMeta[] {
  const realtime = useRealtime();
  const updatePresence = realtime?.updatePresence;
  const members = realtime?.members;
  const selfUserId = realtime?.selfUserId;

  useEffect(() => {
    updatePresence?.({ path });
  }, [updatePresence, path]);

  return useMemo(() => {
    if (!members || path === null) return [];
    const byUser = new Map<string, PresenceMeta>();
    for (const meta of members) {
      if (meta.path !== path || meta.userId === selfUserId) continue;
      if (!byUser.has(meta.userId)) byUser.set(meta.userId, meta);
    }
    return [...byUser.values()];
  }, [members, path, selfUserId]);
}

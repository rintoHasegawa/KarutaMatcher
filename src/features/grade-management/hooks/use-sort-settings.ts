'use client';

import { useCallback, useEffect, useState } from 'react';

import { DEFAULT_SORT_ORDER } from '@/constants/sort';
import type { SortField } from '@/constants/sort';

/** ソート順設定の取得・更新を管理するフック */
export function useSortSettings() {
  const [sortOrder, setSortOrder] = useState<SortField[]>(DEFAULT_SORT_ORDER);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    setError(null);

    const res = await fetch('/api/sort-settings');
    if (!res.ok) {
      setError('ソート設定の取得に失敗しました');
      setLoading(false);
      return;
    }

    const data = await res.json();
    setSortOrder(data.sortOrder ?? DEFAULT_SORT_ORDER);
    setLoading(false);
  }, []);

  // マウント時の初回取得。effect 内で同期的に setState しないよう
  // マイクロタスクへ逃がす（リフェッチ用の fetchSettings 本体は変更しない）
  useEffect(() => {
    void Promise.resolve().then(fetchSettings);
  }, [fetchSettings]);

  const updateSortOrder = useCallback(async (order: SortField[]) => {
    setError(null);
    setSortOrder(order);

    const res = await fetch('/api/sort-settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sortOrder: order }),
    });

    if (!res.ok) {
      setError('ソート設定の更新に失敗しました');
      await fetchSettings();
      return false;
    }
    return true;
  }, [fetchSettings]);

  return { sortOrder, loading, error, updateSortOrder };
}

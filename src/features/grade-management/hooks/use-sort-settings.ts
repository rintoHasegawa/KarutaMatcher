'use client';

import { useCallback, useEffect, useState } from 'react';

import { DEFAULT_SORT_ORDER } from '@/constants/sort';
import type { SortField } from '@/constants/sort';

type SortSettings = {
  matchSortOrder: SortField[];
  statisticsSortOrder: SortField[];
};

/** ソート順設定の取得・更新を管理するフック */
export function useSortSettings() {
  const [settings, setSettings] = useState<SortSettings>({
    matchSortOrder: DEFAULT_SORT_ORDER,
    statisticsSortOrder: DEFAULT_SORT_ORDER,
  });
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
    setSettings({
      matchSortOrder: data.matchSortOrder ?? DEFAULT_SORT_ORDER,
      statisticsSortOrder: data.statisticsSortOrder ?? DEFAULT_SORT_ORDER,
    });
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  const updateMatchSortOrder = useCallback(async (order: SortField[]) => {
    setError(null);
    setSettings((prev) => ({ ...prev, matchSortOrder: order }));

    const res = await fetch('/api/sort-settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchSortOrder: order }),
    });

    if (!res.ok) {
      setError('ソート設定の更新に失敗しました');
      await fetchSettings();
      return false;
    }
    return true;
  }, [fetchSettings]);

  const updateStatisticsSortOrder = useCallback(async (order: SortField[]) => {
    setError(null);
    setSettings((prev) => ({ ...prev, statisticsSortOrder: order }));

    const res = await fetch('/api/sort-settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ statisticsSortOrder: order }),
    });

    if (!res.ok) {
      setError('ソート設定の更新に失敗しました');
      await fetchSettings();
      return false;
    }
    return true;
  }, [fetchSettings]);

  return {
    settings,
    loading,
    error,
    updateMatchSortOrder,
    updateStatisticsSortOrder,
  };
}

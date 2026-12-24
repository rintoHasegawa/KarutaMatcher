'use client';

import { useCallback } from 'react';

import { apiFetch } from '@/lib/api/client';
import { DEFAULT_SORT_ORDER } from '@/constants/sort';
import type { SortField } from '@/constants/sort';
import { SORT_SETTINGS_MESSAGES } from '@/constants/messages';
import { useAsyncResource } from '@/hooks/use-async-resource';

async function fetchSortOrder(): Promise<SortField[]> {
  const res = await apiFetch('/api/sort-settings');
  if (!res.ok) throw new Error('failed to fetch sort settings');
  const data = await res.json();
  return data.sortOrder ?? DEFAULT_SORT_ORDER;
}

/** ソート順設定の取得・更新を管理するフック */
export function useSortSettings() {
  const {
    data: sortOrder,
    setData: setSortOrder,
    loading,
    error,
    setError,
  } = useAsyncResource<SortField[]>(fetchSortOrder, DEFAULT_SORT_ORDER, SORT_SETTINGS_MESSAGES.fetchFailed);

  const updateSortOrder = useCallback(
    async (order: SortField[]) => {
      const previousOrder = sortOrder;
      setError(null);
      setSortOrder(order); // 楽観的更新

      try {
        const res = await apiFetch('/api/sort-settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sortOrder: order }),
        });
        if (!res.ok) throw new Error('failed to update sort settings');
      } catch {
        // 通信エラーも含む．再 GET ではなくローカルでロールバックする（エラー表示を消さないため）
        setSortOrder(previousOrder);
        setError(SORT_SETTINGS_MESSAGES.updateFailed);
        return false;
      }
      return true;
    },
    [sortOrder, setSortOrder, setError],
  );

  return { sortOrder, loading, error, updateSortOrder };
}

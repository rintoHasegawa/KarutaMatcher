'use client';

import { useCallback } from 'react';

import { apiFetch } from '@/lib/api/client';
import { GRADE_OPTION_MESSAGES } from '@/constants/messages';
import { useAsyncResource } from '@/hooks/use-async-resource';

type GradeOption = {
  id: string;
  template_id: string;
  label: string;
  sort_order: number;
};

async function fetchGradeOptions(): Promise<GradeOption[]> {
  const res = await apiFetch('/api/grade-options');
  if (!res.ok) throw new Error('failed to fetch grade options');
  return res.json();
}

/** 区分選択肢の CRUD・並べ替えを管理するフック */
export function useGradeOptionsManager() {
  const {
    data: options,
    setData: setOptions,
    loading,
    error,
    setError,
    refetch,
  } = useAsyncResource<GradeOption[]>(fetchGradeOptions, [], GRADE_OPTION_MESSAGES.fetchFailed);

  const addOption = useCallback(
    async (label: string) => {
      setError(null);
      const res = await apiFetch('/api/grade-options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label }),
      });

      if (!res.ok) {
        const body = await res.json();
        setError(body.error ?? GRADE_OPTION_MESSAGES.addFailed);
        return false;
      }

      await refetch();
      return true;
    },
    [refetch, setError],
  );

  const updateOption = useCallback(
    async (id: string, label: string) => {
      setError(null);
      const res = await apiFetch(`/api/grade-options/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label }),
      });

      if (!res.ok) {
        const body = await res.json();
        setError(body.error ?? GRADE_OPTION_MESSAGES.updateFailed);
        return false;
      }

      await refetch();
      return true;
    },
    [refetch, setError],
  );

  const deleteOption = useCallback(
    async (id: string) => {
      setError(null);
      const res = await apiFetch(`/api/grade-options/${id}`, { method: 'DELETE' });

      if (!res.ok) {
        const body = await res.json();
        setError(body.error ?? GRADE_OPTION_MESSAGES.deleteFailed);
        return false;
      }

      await refetch();
      return true;
    },
    [refetch, setError],
  );

  const reorderOptions = useCallback(
    async (orderedIds: string[]) => {
      const previousOptions = options;
      setError(null);

      // 楽観的更新
      setOptions((prev) => {
        const map = new Map(prev.map((o) => [o.id, o]));
        return orderedIds
          .map((id, i) => {
            const opt = map.get(id);
            return opt ? { ...opt, sort_order: i + 1 } : null;
          })
          .filter((o): o is GradeOption => o !== null);
      });

      const res = await apiFetch('/api/grade-options/reorder', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedIds }),
      });

      if (!res.ok) {
        const body = await res.json();
        // 再 GET ではなくローカルでロールバックする（エラー表示を消さないため）
        setOptions(previousOptions);
        setError(body.error ?? GRADE_OPTION_MESSAGES.reorderFailed);
        return false;
      }

      return true;
    },
    [options, setOptions, setError],
  );

  return {
    options,
    loading,
    error,
    addOption,
    updateOption,
    deleteOption,
    reorderOptions,
    refetch,
  };
}

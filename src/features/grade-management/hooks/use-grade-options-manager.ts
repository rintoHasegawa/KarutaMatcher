'use client';

import { useCallback, useEffect, useState } from 'react';

type GradeOption = {
  id: string;
  template_id: string;
  label: string;
  sort_order: number;
};

/** 区分選択肢の CRUD・並べ替えを管理するフック */
export function useGradeOptionsManager() {
  const [options, setOptions] = useState<GradeOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchOptions = useCallback(async () => {
    setLoading(true);
    setError(null);

    const res = await fetch('/api/grade-options');
    if (!res.ok) {
      setError('区分の取得に失敗しました');
      setLoading(false);
      return;
    }

    const data = await res.json();
    setOptions(data);
    setLoading(false);
  }, []);

  // マウント時の初回取得。effect 内で同期的に setState しないよう
  // マイクロタスクへ逃がす（リフェッチ用の fetchOptions 本体は変更しない）
  useEffect(() => {
    void Promise.resolve().then(fetchOptions);
  }, [fetchOptions]);

  const addOption = useCallback(async (label: string) => {
    setError(null);
    const res = await fetch('/api/grade-options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    });

    if (!res.ok) {
      const body = await res.json();
      setError(body.error ?? '区分の追加に失敗しました');
      return false;
    }

    await fetchOptions();
    return true;
  }, [fetchOptions]);

  const updateOption = useCallback(async (id: string, label: string) => {
    setError(null);
    const res = await fetch(`/api/grade-options/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    });

    if (!res.ok) {
      const body = await res.json();
      setError(body.error ?? '区分の更新に失敗しました');
      return false;
    }

    await fetchOptions();
    return true;
  }, [fetchOptions]);

  const deleteOption = useCallback(async (id: string) => {
    setError(null);
    const res = await fetch(`/api/grade-options/${id}`, { method: 'DELETE' });

    if (!res.ok) {
      const body = await res.json();
      setError(body.error ?? '区分の削除に失敗しました');
      return false;
    }

    await fetchOptions();
    return true;
  }, [fetchOptions]);

  const reorderOptions = useCallback(async (orderedIds: string[]) => {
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

    const res = await fetch('/api/grade-options/reorder', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderedIds }),
    });

    if (!res.ok) {
      const body = await res.json();
      setError(body.error ?? '並べ替えに失敗しました');
      await fetchOptions();
      return false;
    }

    return true;
  }, [fetchOptions]);

  return {
    options,
    loading,
    error,
    addOption,
    updateOption,
    deleteOption,
    reorderOptions,
    refetch: fetchOptions,
  };
}

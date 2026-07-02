'use client';

import { useState, useEffect, useCallback } from 'react';

import { apiFetch } from '@/lib/api/client';
import type { Database } from '@/types/database';

type Match = Database['public']['Tables']['matches']['Row'];

/** 対戦履歴を取得するフック */
export function useMatchHistory(dateFrom?: string, dateTo?: string) {
  const [history, setHistory] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchHistory = useCallback(async () => {
    setLoading(true);
    setError(null);

    const params = new URLSearchParams();
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);

    const url = `/api/matches${params.toString() ? `?${params}` : ''}`;

    try {
      const res = await apiFetch(url);
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || '対戦履歴の取得に失敗しました');
      }
      const data: Match[] = await res.json();
      setHistory(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '不明なエラー');
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  return { history, loading, error, refetch: fetchHistory };
}

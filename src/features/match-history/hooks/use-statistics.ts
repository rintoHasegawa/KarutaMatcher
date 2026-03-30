'use client';

import { useState, useEffect, useCallback } from 'react';

import type { PlayerStatistics, StatisticsFilter } from '../utils/types';

type UseStatisticsReturn = {
  statistics: PlayerStatistics[];
  loading: boolean;
  error: string | null;
  filter: StatisticsFilter;
  setFilter: (filter: StatisticsFilter) => void;
};

export function useStatistics(): UseStatisticsReturn {
  const [statistics, setStatistics] = useState<PlayerStatistics[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatisticsFilter>({
    dateFrom: '',
    dateTo: '',
  });

  const fetchStatistics = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (filter.dateFrom) params.set('date_from', filter.dateFrom);
      if (filter.dateTo) params.set('date_to', filter.dateTo);

      const res = await fetch(`/api/statistics?${params.toString()}`);
      if (!res.ok) throw new Error('統計データの取得に失敗しました');

      const data: PlayerStatistics[] = await res.json();
      setStatistics(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'エラーが発生しました');
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    fetchStatistics();
  }, [fetchStatistics]);

  return { statistics, loading, error, filter, setFilter };
}

'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { apiFetch } from '@/lib/api/client';
import type { ActiveFilter } from '@/constants/player';
import type { RealtimeTable } from '@/constants/realtime';
import type { PlayerStatistics } from '@/types/statistics';

import type { StatisticsFilter } from '../utils/types';

type UseStatisticsReturn = {
  statistics: PlayerStatistics[];
  loading: boolean;
  error: string | null;
  filter: StatisticsFilter;
  setFilter: (filter: StatisticsFilter) => void;
  activeFilter: ActiveFilter;
  setActiveFilter: (filter: ActiveFilter) => void;
  /** 読み込み中の表示を出さずに今の条件で取り直す（他の人の変更を反映するとき） */
  refresh: () => void;
};

// 統計は選手ごとの対戦成績に区分の名前を添えて出す
const STATISTICS_TABLES: readonly RealtimeTable[] = ['matches', 'players', 'grade_options', 'grade_templates'];

export function useStatistics(): UseStatisticsReturn {
  const [statistics, setStatistics] = useState<PlayerStatistics[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatisticsFilter>({
    dateFrom: '',
    dateTo: '',
  });
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('active');
  // 他の人の保存による取り直しでは「読み込み中...」に切り替えず，今の表を出したまま差し替える
  const [refreshKey, setRefreshKey] = useState(0);
  const silentRef = useRef(false);

  useEffect(() => {
    const silent = silentRef.current;
    silentRef.current = false;

    async function fetchStatistics() {
      if (!silent) setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams();
        if (filter.dateFrom) params.set('date_from', filter.dateFrom);
        if (filter.dateTo) params.set('date_to', filter.dateTo);
        params.set('active', activeFilter);

        const res = await apiFetch(`/api/statistics?${params.toString()}`);
        if (!res.ok) throw new Error('統計データの取得に失敗しました');

        const data: PlayerStatistics[] = await res.json();
        setStatistics(data);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'エラーが発生しました');
      } finally {
        setLoading(false);
      }
    }

    fetchStatistics();
  }, [filter, activeFilter, refreshKey]);

  const refresh = useCallback(() => {
    silentRef.current = true;
    setRefreshKey((k) => k + 1);
  }, []);

  useRealtimeRefresh(STATISTICS_TABLES, refresh);

  return { statistics, loading, error, filter, setFilter, activeFilter, setActiveFilter, refresh };
}

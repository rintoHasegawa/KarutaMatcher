'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { apiFetch } from '@/lib/api/client';
import type { ActiveFilter } from '@/constants/player';
import type { RealtimeTable } from '@/constants/realtime';
import type { PlayerStatistics } from '@/types/statistics';

import { DEFAULT_STATISTICS_CONDITION } from '../utils/statistics-filter-query';
import type { StatisticsCondition, StatisticsFilter } from '../utils/types';

type UseStatisticsReturn = {
  statistics: PlayerStatistics[];
  loading: boolean;
  error: string | null;
  filter: StatisticsFilter;
  setFilter: (filter: StatisticsFilter) => void;
  activeFilter: ActiveFilter;
  setActiveFilter: (filter: ActiveFilter) => void;
  /** 今の条件の統計がそろって表示されているか（読み込み中・0 件・取得エラーでは false．CSV 出力に使う） */
  canExport: boolean;
  /** 読み込み中の表示を出さずに今の条件で取り直す（他の人の変更を反映するとき） */
  refresh: () => void;
};

// 統計は選手ごとの対戦成績・参加日数・休みに区分の名前を添えて出す
const STATISTICS_TABLES: readonly RealtimeTable[] = [
  'matches',
  'match_rests',
  'players',
  'grade_options',
  'grade_templates',
];

/**
 * 選手ごとの統計を取得し，絞り込みと他の人の変更の反映を扱う
 * @param initialCondition - 最初に表示するときの条件（URL に残した条件で開くときに渡す）
 */
export function useStatistics(
  initialCondition: StatisticsCondition = DEFAULT_STATISTICS_CONDITION,
): UseStatisticsReturn {
  const [statistics, setStatistics] = useState<PlayerStatistics[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatisticsFilter>({
    dateFrom: initialCondition.dateFrom,
    dateTo: initialCondition.dateTo,
  });
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>(initialCondition.activeFilter);
  // 取得に失敗して前の条件の表が残っている間に出力させないため，表を取得したときの条件を持つ
  const [shown, setShown] = useState<{ filter: StatisticsFilter; activeFilter: ActiveFilter } | null>(null);
  // 他の人の保存による取り直しでは「読み込み中...」に切り替えず，今の表を出したまま差し替える
  const [refreshKey, setRefreshKey] = useState(0);
  const silentRef = useRef(false);

  useEffect(() => {
    // 条件の変更や他の人の保存で取り直したとき，前の取得の応答が遅れて届いても反映しない
    // （古い条件の表で上書きしたり，取得中なのに読み込み中を解除したりしないため）
    let cancelled = false;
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
        if (cancelled) return;
        setStatistics(data);
        setShown({ filter, activeFilter });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'エラーが発生しました');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchStatistics();
    return () => {
      cancelled = true;
    };
  }, [filter, activeFilter, refreshKey]);

  const refresh = useCallback(() => {
    silentRef.current = true;
    setRefreshKey((k) => k + 1);
  }, []);

  useRealtimeRefresh(STATISTICS_TABLES, refresh);

  return {
    statistics,
    loading,
    error,
    filter,
    setFilter,
    activeFilter,
    setActiveFilter,
    canExport:
      !loading &&
      error === null &&
      shown?.filter === filter &&
      shown.activeFilter === activeFilter &&
      statistics.length > 0,
    refresh,
  };
}

'use client';

import { useCallback, useEffect, useState } from 'react';

import type { SortField } from '@/constants/sort';
import { StatisticsView } from '@/features/match-history/components/StatisticsView';
import { useStatistics } from '@/features/match-history/hooks/use-statistics';

export default function StatisticsPage() {
  const { statistics, loading, error, filter, setFilter } = useStatistics();
  const [sortOrder, setSortOrder] = useState<SortField[]>(['name', 'rank', 'grade']);

  const fetchSortSettings = useCallback(async () => {
    const res = await fetch('/api/sort-settings');
    if (res.ok) {
      const data = await res.json();
      if (data.statisticsSortOrder) setSortOrder(data.statisticsSortOrder);
    }
  }, []);

  useEffect(() => {
    fetchSortSettings();
  }, [fetchSortSettings]);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="mb-6 text-xl font-bold text-gray-900">統計</h1>

      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <p className="py-8 text-center text-gray-500">読み込み中...</p>
      ) : (
        <StatisticsView
          statistics={statistics}
          filter={filter}
          sortOrder={sortOrder}
          onFilterChange={setFilter}
        />
      )}
    </div>
  );
}

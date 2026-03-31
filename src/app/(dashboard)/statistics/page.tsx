'use client';

import { StatisticsView } from '@/features/match-history/components/StatisticsView';
import { useStatistics } from '@/features/match-history/hooks/use-statistics';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

export default function StatisticsPage() {
  const { statistics, loading, error, filter, setFilter } = useStatistics();
  const { settings } = useSortSettings();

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
          sortOrder={settings.statisticsSortOrder}
          onFilterChange={setFilter}
        />
      )}
    </div>
  );
}

'use client';

import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { ActiveFilterSelect } from '@/components/ui/ActiveFilterSelect';
import { StatisticsView } from '@/features/match-history/components/StatisticsView';
import { useStatistics } from '@/features/match-history/hooks/use-statistics';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

export default function StatisticsPage() {
  const { statistics, loading, error, filter, setFilter, activeFilter, setActiveFilter } = useStatistics();
  const { sortOrder } = useSortSettings();

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-900">統計</h1>
        <div className="w-36">
          <ActiveFilterSelect value={activeFilter} onChange={setActiveFilter} />
        </div>
      </div>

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

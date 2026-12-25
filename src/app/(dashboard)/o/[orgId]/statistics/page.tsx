'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';

import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { ActiveFilterSelect } from '@/components/ui/ActiveFilterSelect';
import { StatisticsView } from '@/features/match-history/components/StatisticsView';
import { useStatistics } from '@/features/match-history/hooks/use-statistics';
import { useStatisticsFilterUrl } from '@/features/match-history/hooks/use-statistics-filter-url';
import { useStatisticsViewUrl } from '@/features/match-history/hooks/use-statistics-view-url';
import { STATISTICS_FILTER_QUERY } from '@/features/match-history/utils/statistics-filter-query';
import { STATISTICS_VIEW_QUERY } from '@/features/match-history/utils/statistics-view-query';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

function StatisticsContent() {
  const searchParams = useSearchParams();
  const { statistics, loading, error, filter, setFilter, activeFilter, setActiveFilter, canExport } =
    useStatistics(STATISTICS_FILTER_QUERY.parse(searchParams));
  const { applyFilter, applyActiveFilter } = useStatisticsFilterUrl({
    filter,
    activeFilter,
    setFilter,
    setActiveFilter,
  });
  const { viewMode, applyViewMode } = useStatisticsViewUrl(STATISTICS_VIEW_QUERY.parse(searchParams));
  const { sortOrder } = useSortSettings();

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-900">統計</h1>
        <div className="w-36">
          <ActiveFilterSelect value={activeFilter} onChange={applyActiveFilter} />
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      <StatisticsView
        statistics={statistics}
        filter={filter}
        sortOrder={sortOrder}
        loading={loading}
        canExport={canExport}
        onFilterChange={applyFilter}
        viewMode={viewMode}
        onViewModeChange={applyViewMode}
      />
    </div>
  );
}

export default function StatisticsPage() {
  return (
    <Suspense fallback={<p className="py-8 text-center text-gray-500">読み込み中...</p>}>
      <StatisticsContent />
    </Suspense>
  );
}

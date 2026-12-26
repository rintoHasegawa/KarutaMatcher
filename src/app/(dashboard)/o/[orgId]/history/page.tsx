'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { Button } from '@/components/ui/Button';
import { RoleGuard } from '@/components/ui/RoleGuard';
import { useOrgId } from '@/contexts/org-context';
import { MatchHistoryFilter } from '@/features/match-history/components/MatchHistoryFilter';
import { MatchHistoryTable } from '@/features/match-history/components/MatchHistoryTable';
import { useHistoryFilterUrl } from '@/features/match-history/hooks/use-history-filter-url';
import { useMatchHistoryPage } from '@/features/match-history/hooks/use-match-history-page';
import { parseHistoryFilter } from '@/features/match-history/utils/history-filter-query';
import {
  buildMatchHistoryCsv,
  matchHistoryCsvFileName,
} from '@/features/match-history/utils/match-history-csv';
import { downloadCsv } from '@/utils/download-csv';

function HistoryContent() {
  const orgId = useOrgId();
  const {
    matches,
    allMatches,
    restPlayerMap,
    teamMatchMap,
    loading,
    error,
    teamMatchError,
    filter,
    setFilter,
    shownFilter,
    canExport,
    toggleLock,
  } = useMatchHistoryPage(parseHistoryFilter(useSearchParams()));
  const applyFilter = useHistoryFilterUrl(filter, setFilter);

  const handleExport = () => {
    downloadCsv(matchHistoryCsvFileName(filter), buildMatchHistoryCsv(matches, teamMatchMap));
  };

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-900">対戦履歴</h1>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={!canExport} onClick={handleExport}>
            CSV 出力
          </Button>
          <RoleGuard roles={['admin', 'master', 'editor']}>
            <Link href={orgPath(orgId, '/history/new')}>
              <Button>追加</Button>
            </Link>
          </RoleGuard>
        </div>
      </div>

      <MatchHistoryFilter filter={filter} onFilterChange={applyFilter} />

      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {teamMatchError && (
        <p className="mb-4 text-sm text-amber-700">
          {teamMatchError}．団体戦のペアも個人戦として表示しています．再読み込みしてください
        </p>
      )}

      {/* 今の条件の対戦を取得できていないときは，「対戦がない」とは出さない（上のエラーだけを出す） */}
      {loading ? (
        <p className="py-8 text-center text-gray-500">読み込み中...</p>
      ) : matches.length === 0 && shownFilter !== filter ? null : (
        <MatchHistoryTable
          matches={matches}
          allMatches={allMatches}
          restPlayerMap={restPlayerMap}
          teamMatchMap={teamMatchMap}
          isFiltered={!!filter.playerName}
          unrecordedOnly={shownFilter?.unrecordedOnly}
          onToggleLock={toggleLock}
        />
      )}
    </div>
  );
}

export default function HistoryPage() {
  return (
    <Suspense fallback={<p className="py-8 text-center text-gray-500">読み込み中...</p>}>
      <HistoryContent />
    </Suspense>
  );
}

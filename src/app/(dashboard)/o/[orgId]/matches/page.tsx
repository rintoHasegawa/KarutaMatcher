'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { useOrgId } from '@/contexts/org-context';
import { Button } from '@/components/ui/Button';
import { RoleGuard } from '@/components/ui/RoleGuard';
import {
  toMatchPlayer,
  type MatchPlayer,
  type PlayerWithGrade,
} from '@/features/match-decision/utils/types';
import { ParticipantSelector } from '@/features/match-decision/components/ParticipantSelector';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';
import { useNextMatchNo } from '@/features/match-history/hooks/use-next-match-no';
import { useLocalToday } from '@/hooks/use-local-today';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

export default function MatchesPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/history');
  const [players, setPlayers] = useState<MatchPlayer[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    if (typeof window === 'undefined') return new Set<string>();
    const stored = sessionStorage.getItem('selectedParticipantIds');
    if (!stored) return new Set<string>();
    return new Set<string>(JSON.parse(stored));
  });
  const [loading, setLoading] = useState(true);
  // サーバー描画中は null（未確定）．開いたまま日をまたいだら自動で新しい日付に変わる
  const today = useLocalToday();
  const { nextMatchNo } = useNextMatchNo(today);
  const { sortOrder } = useSortSettings();

  useEffect(() => {
    if (isRedirecting) return;

    async function fetchPlayers() {
      setLoading(true);
      try {
        const res = await apiFetch(playersApiPath());
        if (res.ok) {
          const data: PlayerWithGrade[] = await res.json();
          setPlayers(data.map(toMatchPlayer));
        }
      } finally {
        setLoading(false);
      }
    }

    fetchPlayers();
  }, [isRedirecting]);

  const togglePlayer = useCallback((playerId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(playerId)) {
        next.delete(playerId);
      } else {
        next.add(playerId);
      }
      return next;
    });
  }, []);

  const selectAll = useCallback((ids: string[]) => {
    setSelectedIds((prev) => new Set([...prev, ...ids]));
  }, []);

  const deselectAll = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const handleProceed = () => {
    sessionStorage.setItem(
      'selectedParticipantIds',
      JSON.stringify([...selectedIds]),
    );
    router.push(orgPath(orgId, '/matches/decide'));
  };

  if (isRedirecting) return null;

  if (loading) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      {players.length === 0 ? (
        <p className="text-gray-500">
          選手が登録されていません。先に選手を登録してください。
        </p>
      ) : (
        <>
          {today && (
            <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2">
              <span className="text-base font-bold text-blue-800">{today}</span>
              {nextMatchNo != null && (
                <span className="ml-2 text-base font-bold text-blue-800">第{nextMatchNo}試合</span>
              )}
            </div>
          )}

          <section>
            <h2 className="mb-2 text-base font-semibold text-gray-800">
              参加者を選択
            </h2>
            <ParticipantSelector
              players={players}
              selectedIds={selectedIds}
              sortOrder={sortOrder}
              onToggle={togglePlayer}
              onSelectAll={selectAll}
              onDeselectAll={deselectAll}
            />
          </section>

          <RoleGuard roles={['admin', 'master', 'editor']}>
            <div className="mt-6">
              <Button
                onClick={handleProceed}
                disabled={selectedIds.size < 2}
              >
                対戦決めに進む
              </Button>
              {selectedIds.size < 2 && selectedIds.size > 0 && (
                <span className="ml-3 text-sm text-amber-600">
                  2人以上選択してください
                </span>
              )}
            </div>
          </RoleGuard>
        </>
      )}
    </div>
  );
}

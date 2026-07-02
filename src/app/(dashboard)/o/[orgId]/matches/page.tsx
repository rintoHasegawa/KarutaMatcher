'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import { orgPath } from '@/constants/org';
import { useOrgId } from '@/contexts/org-context';
import { Button } from '@/components/ui/Button';
import { RoleGuard } from '@/components/ui/RoleGuard';
import type { MatchPlayer } from '@/features/match-decision/utils/types';
import { ParticipantSelector } from '@/features/match-decision/components/ParticipantSelector';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';
import { useNextMatchNo } from '@/features/match-history/hooks/use-next-match-no';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

type PlayerWithGrade = {
  id: string;
  org_id: string;
  name: string;
  name_kana: string;
  grade_option_id: string | null;
  rank: string;
  is_guest: boolean;
  is_active: boolean;
  guest_org_name: string | null;
  deleted_at: string | null;
  grade_options: { label: string; sort_order: number } | null;
};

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
  const [today] = useState(() => new Date().toISOString().split('T')[0]);
  const nextMatchNo = useNextMatchNo(today);
  const { sortOrder } = useSortSettings();

  const fetchPlayers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(playersApiPath());
      if (res.ok) {
        const data: PlayerWithGrade[] = await res.json();
        setPlayers(
          data.map((p) => ({
            id: p.id,
            name: p.name,
            name_kana: p.name_kana,
            rank: p.rank,
            grade_option_id: p.grade_option_id,
            is_active: p.is_active,
            gradeLabel: p.grade_options?.label,
            gradeSortOrder: p.grade_options?.sort_order,
          })),
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isRedirecting) return;
    fetchPlayers();
  }, [isRedirecting, fetchPlayers]);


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
      <div className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      {players.length === 0 ? (
        <p className="text-gray-500">
          選手が登録されていません。先に選手を登録してください。
        </p>
      ) : (
        <>
          <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2">
            <span className="text-base font-bold text-blue-800">{today}</span>
            {nextMatchNo != null && (
              <span className="ml-2 text-base font-bold text-blue-800">第{nextMatchNo}試合</span>
            )}
          </div>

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

'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import { ATTENDANCE_ANSWER, ATTENDANCE_CHOICE_STORAGE_KEY, type AttendanceAnswer } from '@/constants/attendance';
import { SELECTED_PARTICIPANTS_STORAGE_KEY } from '@/constants/match';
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
import { AttendanceSlotSelector } from '@/features/match-decision/components/AttendanceSlotSelector';
import { useAttendanceDay } from '@/features/match-decision/hooks/use-attendance-day';
import { useAttendancePlayerRegister } from '@/features/match-decision/hooks/use-attendance-player-register';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';
import { useNextMatchNo } from '@/features/match-history/hooks/use-next-match-no';
import { useLocalToday } from '@/hooks/use-local-today';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';
import type { AttendanceDaySlot } from '@/types/attendance';

export default function MatchesPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/history');
  const [players, setPlayers] = useState<MatchPlayer[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    if (typeof window === 'undefined') return new Set<string>();
    const stored = sessionStorage.getItem(SELECTED_PARTICIPANTS_STORAGE_KEY);
    if (!stored) return new Set<string>();
    return new Set<string>(JSON.parse(stored));
  });
  const [loading, setLoading] = useState(true);
  // サーバー描画中は null（未確定）．開いたまま日をまたいだら自動で新しい日付に変わる
  const today = useLocalToday();
  const { nextMatchNo } = useNextMatchNo(today);
  const { sortOrder } = useSortSettings();
  // 対戦の日の候補を含む出欠表を読む（調整さんの出欠表は開いたときに取り込み直す）
  const {
    day: attendanceDay,
    refreshing: attendanceRefreshing,
    error: attendanceError,
    refresh: refreshAttendance,
  } = useAttendanceDay(today);
  const [selectedChoiceId, setSelectedChoiceId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return sessionStorage.getItem(ATTENDANCE_CHOICE_STORAGE_KEY);
  });
  // 日をまたいで開いたままのときは前日の出欠を使わない
  const currentAttendance = attendanceDay && attendanceDay.date === today ? attendanceDay : null;
  const selectedSlot = currentAttendance?.slots.find((s) => s.choiceId === selectedChoiceId) ?? null;
  const attendanceMarks = useMemo(
    () =>
      selectedSlot
        ? new Map(Object.entries(selectedSlot.answers) as [string, AttendanceAnswer][])
        : undefined,
    [selectedSlot],
  );

  const playerIds = useMemo(() => new Set(players.map((p) => p.id)), [players]);
  // 一致する選手がいなかった名前を選手登録して戻ってきたときに，新しく当たった ○ の選手を参加者に加える
  const prepareRegisterPlayer = useAttendancePlayerRegister({
    selectedSlot,
    ready: currentAttendance !== null && !loading,
    playerIds,
    selectedIds,
    setSelectedIds,
  });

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

  /**
   * 出欠の時間帯を選ぶ．○ の選手だけを参加者に選んだ状態にする（△・×・未回答は選ばない）．
   * 「使わない」を選んだときは参加者の選択を変えない
   */
  const applyAttendanceSlot = useCallback(
    (slot: AttendanceDaySlot | null) => {
      setSelectedChoiceId(slot?.choiceId ?? null);
      if (!slot) return;
      // 削除済み等で選手一覧にいない選手は選ばない（対戦決定画面で参加者として扱えない）
      const known = new Set(players.map((p) => p.id));
      setSelectedIds(
        new Set(
          Object.entries(slot.answers)
            .filter(([id, answer]) => answer === ATTENDANCE_ANSWER.YES && known.has(id))
            .map(([id]) => id),
        ),
      );
    },
    [players],
  );

  const handleRefreshAttendance = async () => {
    const result = await refreshAttendance();
    // 時間帯を選んでいれば，取り込み直した（読み直した）回答で選び直す（最新の ○ を反映する）
    const slot = result?.slots.find((s) => s.choiceId === selectedChoiceId);
    if (slot) applyAttendanceSlot(slot);
  };

  const handleProceed = () => {
    sessionStorage.setItem(
      SELECTED_PARTICIPANTS_STORAGE_KEY,
      JSON.stringify([...selectedIds]),
    );
    if (selectedSlot) {
      sessionStorage.setItem(ATTENDANCE_CHOICE_STORAGE_KEY, selectedSlot.choiceId);
    } else {
      sessionStorage.removeItem(ATTENDANCE_CHOICE_STORAGE_KEY);
    }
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

          {currentAttendance && currentAttendance.slots.length > 0 ? (
            <AttendanceSlotSelector
              day={currentAttendance}
              selectedChoiceId={selectedSlot?.choiceId ?? null}
              refreshing={attendanceRefreshing}
              error={attendanceError}
              onSelect={applyAttendanceSlot}
              onRefresh={handleRefreshAttendance}
              onBeforeRegisterPlayer={prepareRegisterPlayer}
            />
          ) : (
            attendanceError && <p className="mb-4 text-sm text-amber-700">{attendanceError}</p>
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
              attendanceMarks={attendanceMarks}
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

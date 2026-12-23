'use client';

import { useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';

import { ATTENDANCE_ANSWER, type AttendanceAnswer } from '@/constants/attendance';
import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import type { RealtimeTable } from '@/constants/realtime';
import { useOrgId } from '@/contexts/org-context';
import { Button } from '@/components/ui/Button';
import { RoleGuard } from '@/components/ui/RoleGuard';
import { ParticipantSelector } from '@/features/match-decision/components/ParticipantSelector';
import { AttendanceSlotSelector } from '@/features/match-decision/components/AttendanceSlotSelector';
import { useMatchDraft } from '@/features/match-decision/contexts/match-draft-context';
import { useAttendanceDay } from '@/features/match-decision/hooks/use-attendance-day';
import { useAttendancePlayerRegister } from '@/features/match-decision/hooks/use-attendance-player-register';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';
import { useNextMatchNo } from '@/features/match-history/hooks/use-next-match-no';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';
import type { AttendanceDaySlot } from '@/types/attendance';

/** 次の試合番号に影響するテーブル */
const MATCH_NO_TABLES: readonly RealtimeTable[] = ['matches'];

/** 時間帯に ○ と答えた選手の ID */
function yesPlayerIds(slot: AttendanceDaySlot): string[] {
  return Object.entries(slot.answers)
    .filter(([, answer]) => answer === ATTENDANCE_ANSWER.YES)
    .map(([id]) => id);
}

export default function MatchesPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/history');
  // 参加者と出欠の時間帯は，かるた会で共有する下書きに持つ（日付のサーバー描画中は null）
  const { state, attendanceChoiceId, date: today, loadError, dispatch } = useMatchDraft();
  const { nextMatchNo, refreshSilently: refreshNextMatchNo } = useNextMatchNo(today);
  useRealtimeRefresh(MATCH_NO_TABLES, refreshNextMatchNo);
  const { sortOrder } = useSortSettings();
  // 対戦の日の候補を含む出欠表を読む（調整さんの出欠表は開いたときに取り込み直す）
  const {
    day: attendanceDay,
    refreshing: attendanceRefreshing,
    error: attendanceError,
    refresh: refreshAttendance,
  } = useAttendanceDay(today);
  // 日をまたいで開いたままのときは前日の出欠を使わない
  const currentAttendance = attendanceDay && attendanceDay.date === today ? attendanceDay : null;
  const selectedSlot = currentAttendance?.slots.find((s) => s.choiceId === attendanceChoiceId) ?? null;
  const attendanceMarks = useMemo(
    () =>
      selectedSlot
        ? new Map(Object.entries(selectedSlot.answers) as [string, AttendanceAnswer][])
        : undefined,
    [selectedSlot],
  );

  const players = state?.allPlayers;
  const playerIds = useMemo(() => new Set(players?.map((p) => p.id)), [players]);
  const addParticipants = useCallback(
    (ids: string[]) => {
      dispatch({ type: 'addParticipants', playerIds: ids });
    },
    [dispatch],
  );
  // 一致する選手がいなかった名前を選手登録して戻ってきたときに，新しく当たった ○ の選手を参加者に加える
  const prepareRegisterPlayer = useAttendancePlayerRegister({
    selectedSlot,
    ready: currentAttendance !== null && state !== null,
    playerIds,
    onAddParticipants: addParticipants,
  });

  /**
   * 出欠の時間帯を選ぶ．○ の選手だけを参加者に選んだ状態にする（△・×・未回答は選ばない）．
   * 「使わない」を選んだときは参加者の選択を変えない
   */
  const applyAttendanceSlot = (slot: AttendanceDaySlot | null) => {
    if (!slot) {
      dispatch({ type: 'setAttendanceChoice', choiceId: null });
      return;
    }
    dispatch({
      type: 'applyAttendanceSlot',
      choiceId: slot.choiceId,
      // 削除済み等で選手一覧にいない選手は選ばない（対戦決定画面で参加者として扱えない）
      playerIds: yesPlayerIds(slot).filter((id) => playerIds.has(id)),
    });
  };

  const handleRefreshAttendance = async () => {
    const result = await refreshAttendance();
    if (!result) return;
    // 時間帯を選んでいれば，取り込み直した（読み直した）回答で選び直す（最新の ○ を反映する）．
    // 待っている間に時間帯が替わることがあるため，どの時間帯かは下書きに適用するときに決める
    // （選手一覧にいない選手も，そのときに外れる）
    dispatch({
      type: 'refreshAttendanceSlots',
      slots: result.slots.map((slot) => ({ choiceId: slot.choiceId, playerIds: yesPlayerIds(slot) })),
    });
  };

  if (isRedirecting) return null;

  if (!state) {
    // 取得できない理由は MatchDraftNotice（layout）が出す
    if (loadError) return null;
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  const { selectedIds } = state;

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      {state.allPlayers.length === 0 ? (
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
              players={state.allPlayers}
              selectedIds={selectedIds}
              sortOrder={sortOrder}
              onToggle={(playerId) =>
                dispatch({ type: 'setParticipant', playerId, on: !selectedIds.has(playerId) })
              }
              onSelectAll={addParticipants}
              onDeselectAll={() => dispatch({ type: 'clearParticipants' })}
              attendanceMarks={attendanceMarks}
            />
          </section>

          <RoleGuard roles={['admin', 'master', 'editor']}>
            <div className="mt-6">
              <Button
                onClick={() => router.push(orgPath(orgId, '/matches/decide'))}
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

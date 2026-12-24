'use client';

import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { AttendanceSlotSelector } from '@/features/match-decision/components/AttendanceSlotSelector';
import { MatchDecisionLayout } from '@/features/match-decision/components/MatchDecisionLayout';
import { PairLossConfirmDialog } from '@/features/match-decision/components/PairLossConfirmDialog';
import { SavedMatchNotice } from '@/features/match-decision/components/SavedMatchNotice';
import { useMatchDraft } from '@/features/match-decision/contexts/match-draft-context';
import { useAttendanceParticipants } from '@/features/match-decision/hooks/use-attendance-participants';
import { useDecisionHistory } from '@/features/match-decision/hooks/use-decision-history';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

/** 対戦を決める画面（参加者を選びながら，組み合わせを決めて保存する） */
export default function MatchesPage() {
  const isRedirecting = useViewerRedirect('/history');
  const { state, loadError, lastCommit, historyRevision } = useMatchDraft();
  const attendance = useAttendanceParticipants(!isRedirecting);
  const { history, restHistory, loading: historyLoading, historyLoad } = useDecisionHistory(
    !isRedirecting,
    historyRevision,
  );

  if (isRedirecting) return null;

  // 取得できない理由は MatchDraftNotice（layout）が出す
  if (!state && loadError) return null;

  if (state?.allPlayers.length === 0) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">選手が登録されていません。先に選手を登録してください。</p>
      </div>
    );
  }

  // 履歴が無いまま「対戦を決める」を押すと，直前の相手と当たる組み合わせになりうるため，最初の取得の結果が出るまで待つ
  // （取得に失敗したら画面を出し，「対戦を決める」だけを押せなくする）
  if (!state || historyLoading) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <SavedMatchNotice match={lastCommit} />

      {attendance.day && attendance.day.slots.length > 0 ? (
        <AttendanceSlotSelector
          day={attendance.day}
          selectedChoiceId={attendance.selectedChoiceId}
          refreshing={attendance.refreshing}
          error={attendance.error}
          onSelect={attendance.selectSlot}
          onRefresh={attendance.refresh}
          onBeforeRegisterPlayer={attendance.prepareRegisterPlayer}
        />
      ) : (
        attendance.error && <p className="mb-4 text-sm text-amber-700">{attendance.error}</p>
      )}

      <MatchDecisionLayout
        history={history}
        restHistory={restHistory}
        historyLoad={historyLoad}
        attendanceMarks={attendance.marks}
      />
      <PairLossConfirmDialog {...attendance.slotConfirm} />
      <PairLossConfirmDialog {...attendance.refreshConfirm} />
    </div>
  );
}

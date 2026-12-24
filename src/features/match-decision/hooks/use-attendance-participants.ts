'use client';

import { useCallback, useMemo } from 'react';

import { ATTENDANCE_ANSWER, type AttendanceAnswer } from '@/constants/attendance';
import type { AttendanceDaySlot } from '@/types/attendance';

import { useMatchDraft } from '../contexts/match-draft-context';
import { useAttendanceDay } from './use-attendance-day';
import { useAttendancePlayerRegister } from './use-attendance-player-register';
import { usePairLossConfirm } from './use-pair-loss-confirm';

/** 時間帯に ○ と答えた選手の ID */
function yesPlayerIds(slot: AttendanceDaySlot): string[] {
  return Object.entries(slot.answers)
    .filter(([, answer]) => answer === ATTENDANCE_ANSWER.YES)
    .map(([id]) => id);
}

/**
 * 出欠の時間帯から参加者を選ぶ操作（選んだ時間帯と参加者は，かるた会で共有する下書きに持つ）
 * @param enabled - 出欠を取得するか（別の画面へ移る途中のロールでは取得しない）
 */
export function useAttendanceParticipants(enabled: boolean) {
  const { state, attendanceChoiceId, date: today, dispatch } = useMatchDraft();
  // 対戦の日の候補を含む出欠表を読む（調整さんの出欠表は開いたときに取り込み直す）
  const { day, refreshing, error, refresh: refreshDay } = useAttendanceDay(enabled ? today : null);
  // 日をまたいで開いたままのときは前日の出欠を使わない
  const currentDay = day && day.date === today ? day : null;
  const selectedSlot = currentDay?.slots.find((s) => s.choiceId === attendanceChoiceId) ?? null;
  const marks = useMemo(
    () =>
      selectedSlot
        ? new Map(Object.entries(selectedSlot.answers) as [string, AttendanceAnswer][])
        : undefined,
    [selectedSlot],
  );

  const slotChange = usePairLossConfirm(dispatch);
  const reselection = usePairLossConfirm(dispatch);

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
    ready: currentDay !== null && state !== null,
    playerIds,
    onAddParticipants: addParticipants,
  });

  /**
   * 出欠の時間帯を選ぶ．○ の選手だけを参加者に選んだ状態にする（△・×・未回答は選ばない）．
   * 「使わない」を選んだときは参加者の選択を変えない
   */
  const selectSlot = (slot: AttendanceDaySlot | null) => {
    if (!slot) {
      dispatch({ type: 'setAttendanceChoice', choiceId: null });
      return;
    }
    slotChange.request({
      type: 'applyAttendanceSlot',
      choiceId: slot.choiceId,
      // 削除済み等で選手一覧にいない選手は選ばない（参加者として扱えない）
      playerIds: yesPlayerIds(slot).filter((id) => playerIds.has(id)),
    });
  };

  const refresh = async () => {
    const result = await refreshDay();
    if (!result) return;
    // 時間帯を選んでいれば，取り込み直した（読み直した）回答で選び直す（最新の ○ を反映する）．
    // 待っている間に時間帯が替わることがあるため，どの時間帯かは下書きに適用するときに決める
    // （選手一覧にいない選手も，そのときに外れる）
    reselection.request({
      type: 'refreshAttendanceSlots',
      slots: result.slots.map((slot) => ({ choiceId: slot.choiceId, playerIds: yesPlayerIds(slot) })),
    });
  };

  return {
    /** その日の出欠（取得前・別の日のものなら null） */
    day: currentDay,
    selectedChoiceId: selectedSlot?.choiceId ?? null,
    /** 選んだ時間帯での回答（選手 ID → 回答．時間帯を選んでいなければ undefined） */
    marks,
    refreshing,
    error,
    selectSlot,
    refresh,
    /** 時間帯の選択でペアが消えるときの確認 */
    slotConfirm: slotChange.confirm,
    /** 取り込み直した（読み直した）回答での選び直しでペアが消えるときの確認 */
    refreshConfirm: reselection.confirm,
    /** 「選手として登録」へ移る直前に呼ぶ */
    prepareRegisterPlayer,
  };
}

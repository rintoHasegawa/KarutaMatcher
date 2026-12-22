'use client';

import { useCallback, useEffect, useRef } from 'react';

import { ATTENDANCE_ANSWER, ATTENDANCE_REGISTER_PENDING_STORAGE_KEY } from '@/constants/attendance';
import type { AttendanceDaySlot } from '@/types/attendance';

function readPendingKnownIds(): Set<string> | null {
  const stored = sessionStorage.getItem(ATTENDANCE_REGISTER_PENDING_STORAGE_KEY);
  if (!stored) return null;
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? new Set(parsed.filter((id): id is string => typeof id === 'string')) : null;
  } catch {
    return null;
  }
}

type UseAttendancePlayerRegisterArgs = {
  /** 選んでいる出欠の時間帯（選んでいなければ null） */
  selectedSlot: AttendanceDaySlot | null;
  /** 出欠・選手一覧・下書きを読み終えたか（読み終えてから新しく当たった選手を加える） */
  ready: boolean;
  /** 選手一覧に今いる選手 ID（削除済み等で一覧にいない選手は参加者にしない） */
  playerIds: Set<string>;
  /** 参加者に加える */
  onAddParticipants: (playerIds: string[]) => void;
};

/**
 * 対戦決定の参加者選択から，一致する選手がいなかった調整さんの名前を選手登録しに行き，戻ってきたときに
 * 登録で新しく当たった ○ の選手だけを参加者に加える（手で外した ○ の選手は選び直さない）．
 * 参加者の選択・時間帯は共有の下書きに残っているため，ここでは行く前にその時間帯で選手に当たっていた
 * 選手だけを（登録しに行った端末だけの情報として）保存する
 * @returns 選手登録へ移る直前に呼ぶ関数
 */
export function useAttendancePlayerRegister({
  selectedSlot,
  ready,
  playerIds,
  onAddParticipants,
}: UseAttendancePlayerRegisterArgs) {
  const pendingKnownIdsRef = useRef<Set<string> | null>(null);

  // 読み取ったら保存は消す（次に開いたときに再び加えない）
  useEffect(() => {
    pendingKnownIdsRef.current = readPendingKnownIds() ?? pendingKnownIdsRef.current;
    sessionStorage.removeItem(ATTENDANCE_REGISTER_PENDING_STORAGE_KEY);
  }, []);

  // 取得の完了を待ってから 1 回だけ加える
  useEffect(() => {
    const knownIds = pendingKnownIdsRef.current;
    if (!knownIds || !ready) return;
    pendingKnownIdsRef.current = null;
    if (!selectedSlot) return;
    const added = Object.entries(selectedSlot.answers)
      .filter(([id, answer]) => answer === ATTENDANCE_ANSWER.YES && !knownIds.has(id) && playerIds.has(id))
      .map(([id]) => id);
    if (added.length > 0) onAddParticipants(added);
  }, [ready, selectedSlot, playerIds, onAddParticipants]);

  return useCallback(() => {
    if (selectedSlot) {
      sessionStorage.setItem(
        ATTENDANCE_REGISTER_PENDING_STORAGE_KEY,
        JSON.stringify(Object.keys(selectedSlot.answers)),
      );
    } else {
      sessionStorage.removeItem(ATTENDANCE_REGISTER_PENDING_STORAGE_KEY);
    }
  }, [selectedSlot]);
}

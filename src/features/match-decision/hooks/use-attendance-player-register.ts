'use client';

import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

import {
  ATTENDANCE_ANSWER,
  ATTENDANCE_CHOICE_STORAGE_KEY,
  ATTENDANCE_REGISTER_PENDING_STORAGE_KEY,
} from '@/constants/attendance';
import { SELECTED_PARTICIPANTS_STORAGE_KEY } from '@/constants/match';
import type { AttendanceDaySlot } from '@/types/attendance';

function readPendingKnownIds(): Set<string> | null {
  if (typeof window === 'undefined') return null;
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
  /** 出欠と選手一覧を読み終えたか（読み終えてから新しく当たった選手を加える） */
  ready: boolean;
  /** 選手一覧に今いる選手 ID（削除済み等で一覧にいない選手は参加者にしない） */
  playerIds: Set<string>;
  selectedIds: Set<string>;
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>;
};

/**
 * 対戦決定の参加者選択から，一致する選手がいなかった調整さんの名前を選手登録しに行き，戻ってきたときの状態を保つ．
 * 行く前に参加者の選択・時間帯・その時間帯で選手に当たっていた選手を保存し，戻ってきたら
 * 登録で新しく当たった ○ の選手だけを参加者に加える（手で外した ○ の選手は選び直さない）
 * @returns 選手登録へ移る直前に呼ぶ関数
 */
export function useAttendancePlayerRegister({
  selectedSlot,
  ready,
  playerIds,
  selectedIds,
  setSelectedIds,
}: UseAttendancePlayerRegisterArgs) {
  const [pendingKnownIds, setPendingKnownIds] = useState<Set<string> | null>(readPendingKnownIds);

  // 読み取った内容は state に持ったので，保存は消す（次に開いたときに再び加えない）
  useEffect(() => {
    sessionStorage.removeItem(ATTENDANCE_REGISTER_PENDING_STORAGE_KEY);
  }, []);

  // 取得の完了を待ってから加える．effect 内の同期 setState を避け，レンダー中に調整する（SPEC_01）
  if (pendingKnownIds && ready) {
    setPendingKnownIds(null);
    if (selectedSlot) {
      const added = Object.entries(selectedSlot.answers)
        .filter(([id, answer]) => answer === ATTENDANCE_ANSWER.YES && !pendingKnownIds.has(id) && playerIds.has(id))
        .map(([id]) => id);
      if (added.length > 0) setSelectedIds((prev) => new Set([...prev, ...added]));
    }
  }

  return useCallback(() => {
    sessionStorage.setItem(SELECTED_PARTICIPANTS_STORAGE_KEY, JSON.stringify([...selectedIds]));
    if (selectedSlot) {
      sessionStorage.setItem(ATTENDANCE_CHOICE_STORAGE_KEY, selectedSlot.choiceId);
      sessionStorage.setItem(
        ATTENDANCE_REGISTER_PENDING_STORAGE_KEY,
        JSON.stringify(Object.keys(selectedSlot.answers)),
      );
    } else {
      sessionStorage.removeItem(ATTENDANCE_CHOICE_STORAGE_KEY);
      sessionStorage.removeItem(ATTENDANCE_REGISTER_PENDING_STORAGE_KEY);
    }
  }, [selectedIds, selectedSlot]);
}

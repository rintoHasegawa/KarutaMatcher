'use client';

import type { MatchPlayer } from '../utils/types';
import { formatPreviousDate, type PreviousParticipants } from '../utils/previous-participants';

type PreviousParticipantsButtonProps = {
  /** 前回の参加者（記録が無い・履歴を取得できていないときは null） */
  previous: PreviousParticipants | null;
  /** 画面の日付（YYYY-MM-DD．未確定なら null） */
  today: string | null;
  players: MatchPlayer[];
  selectedIds: Set<string>;
  onAdd: (playerIds: string[]) => void;
};

/**
 * 前の練習日の参加者を，今の参加者に足すボタン．
 * 人数は押すと足される人数を出し，足す人がいなければ練習の途中で邪魔にならないよう何も出さない
 */
export function PreviousParticipantsButton({
  previous,
  today,
  players,
  selectedIds,
  onAdd,
}: PreviousParticipantsButtonProps) {
  if (previous === null || today === null) return null;

  const previousIds = new Set(previous.playerIds);
  // 削除済みの選手は選手一覧にいない．非アクティブの選手は，「一覧から選ぶ」の全選択（最初の表示）と同じく
  // まとめて足す対象にしない（来なくなった人が混ざると，外し忘れて対戦が組まれるため）
  const addable = players.filter((p) => p.is_active && previousIds.has(p.id) && !selectedIds.has(p.id));
  if (addable.length === 0) return null;

  return (
    <button
      type="button"
      onClick={() => onAdd(addable.map((p) => p.id))}
      title={`追加する選手: ${addable.map((p) => p.name).join('、')}`}
      className="mt-2 text-left text-xs text-blue-600 hover:underline"
    >
      前回（{formatPreviousDate(previous.date, today)}）の参加者 {addable.length} 名を追加
    </button>
  );
}

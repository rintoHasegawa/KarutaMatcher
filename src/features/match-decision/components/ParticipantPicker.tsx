'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import type { AttendanceAnswer } from '@/constants/attendance';
import type { SortField } from '@/constants/sort';

import type { PreviousParticipants } from '../utils/previous-participants';
import type { MatchPlayer } from '../utils/types';
import { ParticipantListDialog } from './ParticipantListDialog';
import { ParticipantSearch } from './ParticipantSearch';
import { PreviousParticipantsButton } from './PreviousParticipantsButton';

type ParticipantPickerProps = {
  players: MatchPlayer[];
  selectedIds: Set<string>;
  sortOrder?: SortField[];
  onSetParticipant: (playerId: string, on: boolean) => void;
  onAddParticipants: (playerIds: string[]) => void;
  onClearParticipants: () => void;
  /** 選んだ出欠の時間帯での回答（選手 ID → 回答） */
  attendanceMarks?: Map<string, AttendanceAnswer>;
  /** 前回の参加者（記録が無い・履歴を取得できていないときは null） */
  previousParticipants?: PreviousParticipants | null;
  /** 画面の日付（YYYY-MM-DD．未確定なら null） */
  today?: string | null;
};

/** 参加者を選ぶ欄（検索で 1 人ずつ・前回の参加者をまとめて追加するか，「一覧から選ぶ」で大きなパネルを開く） */
export function ParticipantPicker({ previousParticipants = null, today = null, ...listProps }: ParticipantPickerProps) {
  const { players, selectedIds, onSetParticipant, onAddParticipants } = listProps;
  const [isListOpen, setIsListOpen] = useState(false);

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-800">参加者（{selectedIds.size}名）</h2>
        <Button type="button" variant="secondary" onClick={() => setIsListOpen(true)} className="text-xs">
          一覧から選ぶ
        </Button>
      </div>
      <ParticipantSearch
        players={players}
        selectedIds={selectedIds}
        onAdd={(playerId) => onSetParticipant(playerId, true)}
      />
      <PreviousParticipantsButton
        previous={previousParticipants}
        today={today}
        players={players}
        selectedIds={selectedIds}
        onAdd={onAddParticipants}
      />
      <ParticipantListDialog {...listProps} open={isListOpen} onClose={() => setIsListOpen(false)} />
    </section>
  );
}

'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import type { AttendanceAnswer } from '@/constants/attendance';
import type { SortField } from '@/constants/sort';

import type { MatchPlayer } from '../utils/types';
import { ParticipantListDialog } from './ParticipantListDialog';
import { ParticipantSearch } from './ParticipantSearch';

type ParticipantPickerProps = {
  players: MatchPlayer[];
  selectedIds: Set<string>;
  sortOrder?: SortField[];
  onSetParticipant: (playerId: string, on: boolean) => void;
  onAddParticipants: (playerIds: string[]) => void;
  onClearParticipants: () => void;
  /** 選んだ出欠の時間帯での回答（選手 ID → 回答） */
  attendanceMarks?: Map<string, AttendanceAnswer>;
};

/** 参加者を選ぶ欄（検索で 1 人ずつ追加するか，「一覧から選ぶ」で大きなパネルを開く） */
export function ParticipantPicker(props: ParticipantPickerProps) {
  const { players, selectedIds, onSetParticipant } = props;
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
      <ParticipantListDialog {...props} open={isListOpen} onClose={() => setIsListOpen(false)} />
    </section>
  );
}

'use client';

import { RANK_LABELS } from '@/constants/rank';
import type { Rank } from '@/constants/rank';

type PlayerCardProps = {
  id: string;
  name: string;
  rank: string;
  selected: boolean;
  onToggle: (id: string) => void;
};

/** 選手カード（クリックで選択・解除） */
export function PlayerCard({ id, name, rank, selected, onToggle }: PlayerCardProps) {
  return (
    <button
      type="button"
      onClick={() => onToggle(id)}
      className={`flex w-full items-center gap-2 rounded-lg border-2 px-3 py-2 text-left text-sm transition-colors ${
        selected
          ? 'border-blue-500 bg-blue-50 text-blue-800'
          : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
      }`}
    >
      <span className="font-medium">{name}</span>
      <span className="ml-auto text-xs text-gray-500">
        {RANK_LABELS[rank as Rank] ?? rank}
      </span>
    </button>
  );
}

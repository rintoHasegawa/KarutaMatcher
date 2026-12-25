import { PLAYER_CANDIDATE_DISPLAY_LIMIT } from '@/constants/player';

import type { EditPlayer } from '../utils/types';

type PlayerCandidateListProps = {
  /** 検索で絞り込んだ候補（多いときは先頭の PLAYER_CANDIDATE_DISPLAY_LIMIT 人だけを出す） */
  candidates: EditPlayer[];
  /** 候補が 0 人のときの文言 */
  emptyMessage: string;
  isSelected: (playerId: string) => boolean;
  onSelect: (playerId: string) => void;
};

/** 選手の候補をボタンで並べる一覧（検索欄は並びやフォーカスが画面ごとに違うため，呼び出し側に置く） */
export function PlayerCandidateList({
  candidates,
  emptyMessage,
  isSelected,
  onSelect,
}: PlayerCandidateListProps) {
  if (candidates.length === 0) {
    return <p className="text-xs text-gray-500">{emptyMessage}</p>;
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {candidates.slice(0, PLAYER_CANDIDATE_DISPLAY_LIMIT).map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => onSelect(p.id)}
          className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
            isSelected(p.id)
              ? 'border-blue-500 bg-blue-100 font-bold text-blue-700'
              : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
          }`}
        >
          {p.name}
        </button>
      ))}
    </div>
  );
}

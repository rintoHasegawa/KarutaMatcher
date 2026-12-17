'use client';

import { useState } from 'react';

import { getRankStyles } from '@/constants/rank';

import type { MatchPlayer, MatchPreference, DragData } from '../utils/types';
import { isDragData } from '../utils/types';
import { isPairDrag } from '../utils/pair-drag';
import { PREFERENCE_MINI_BADGE } from './PreferenceSelector';

/** カード幅（最大8文字の名前に対応） */
export const PLAYER_CARD_WIDTH = 'w-[7rem]';

type DraggablePlayerCardProps = {
  player: MatchPlayer;
  pairIndex: number;
  position: 'player1' | 'player2';
  isSelected: boolean;
  isSwapTarget: boolean;
  disabled?: boolean;
  preference?: MatchPreference;
  onClick: () => void;
  onSwap: (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => void;
  onReplaceFromSidebar?: (pairIndex: number, position: 'player1' | 'player2', unmatchedPlayerId: string) => void;
  onSwapWithRest?: (pairIndex: number, position: 'player1' | 'player2') => void;
};

/** ドラッグ&ドロップ + クリックで交換対象を選ぶ選手カード */
export function DraggablePlayerCard({
  player,
  pairIndex,
  position,
  isSelected,
  isSwapTarget,
  disabled,
  preference,
  onClick,
  onSwap,
  onReplaceFromSidebar,
  onSwapWithRest,
}: DraggablePlayerCardProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const rankStyles = getRankStyles(player.rank);

  const handleDragStart = (e: React.DragEvent) => {
    const dragData: DragData = { playerId: player.id, source: 'pair', pairIndex, position };
    e.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    // ペアごとのドラッグ（団体戦への出し入れ）は選手の入れ替え先として受け取らない
    if (isPairDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);

    try {
      const raw: unknown = JSON.parse(e.dataTransfer.getData('text/plain'));
      if (!isDragData(raw)) return;
      if (raw.playerId === player.id) return;

      if (raw.source === 'sidebar' && onReplaceFromSidebar) {
        onReplaceFromSidebar(pairIndex, position, raw.playerId);
      } else if (raw.source === 'pair') {
        onSwap(raw.pairIndex, raw.position, player.id);
      } else if (raw.source === 'rest' && onSwapWithRest) {
        onSwapWithRest(pairIndex, position);
      }
    } catch {
      // invalid drag data
    }
  };

  const miniBadge = preference ? PREFERENCE_MINI_BADGE[preference] : null;

  const badgeEl = miniBadge && (
    <span className={`absolute right-0.5 top-0 rounded-sm px-1 text-[10px] font-bold leading-tight opacity-80 ${miniBadge.color}`}>
      {miniBadge.label}
    </span>
  );

  if (disabled) {
    return (
      <span className={`relative inline-flex w-full items-center justify-center truncate rounded-md border px-2 py-1 text-sm font-medium ${rankStyles.border} ${rankStyles.bg} text-gray-900`}>
        {player.name}
        {badgeEl}
      </span>
    );
  }

  return (
    <button
      type="button"
      draggable
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative inline-flex w-full items-center justify-center truncate rounded-md border px-2 py-1 text-sm font-medium transition-colors cursor-grab active:cursor-grabbing ${rankStyles.bg} text-gray-900 ${
        isDragOver
          ? 'border-green-500 ring-2 ring-green-300'
          : isSelected
            ? 'border-blue-500 ring-2 ring-blue-400'
            : isSwapTarget
              ? `${rankStyles.border} ring-1 ring-blue-300`
              : `${rankStyles.border} hover:ring-1 hover:ring-gray-300`
      }`}
    >
      {player.name}
      {badgeEl}
    </button>
  );
}

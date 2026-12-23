'use client';

import { useState } from 'react';

import { getRankStyles } from '@/constants/rank';
import { CloseIcon } from '@/components/icons/CloseIcon';

import type { MatchPlayer, DragData } from '../utils/types';
import { isDragData } from '../utils/types';
import { acceptPlayerDragOver } from '../utils/pair-drag';
import type { PlayerSelection } from '../hooks/use-match-decision';
import { PLAYER_CARD_WIDTH } from './DraggablePlayerCard';
import { PreferenceMenu } from './PreferenceSelector';

type RestPlayerLaneProps = {
  restPlayer: MatchPlayer | null;
  restLocked: boolean;
  isOdd: boolean;
  selection: PlayerSelection | null;
  onSetRestPlayer: (player: MatchPlayer | null) => void;
  onToggleRestLock: () => void;
  onSelectRestPlayer: () => void;
  onSwapWithRest: (pairIndex: number, position: 'player1' | 'player2', draggedPlayerId?: string) => void;
  onReplaceRestFromSidebar: (sidebarPlayerId: string) => void;
  /** 休みの選手を参加から外す（右クリック・長押しのメニューから） */
  onRemoveParticipant?: (playerId: string) => void;
};

export function RestPlayerLane({
  restPlayer,
  restLocked,
  isOdd,
  selection,
  onSetRestPlayer,
  onToggleRestLock,
  onSelectRestPlayer,
  onSwapWithRest,
  onReplaceRestFromSidebar,
  onRemoveParticipant,
}: RestPlayerLaneProps) {
  const [isDragOver, setIsDragOver] = useState(false);

  if (!isOdd) return null;

  const handleDragStart = (e: React.DragEvent) => {
    if (!restPlayer || restLocked) return;
    const dragData: DragData = { playerId: restPlayer.id, source: 'rest' };
    e.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (restLocked) return;
    if (acceptPlayerDragOver(e)) setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (restLocked) return;

    try {
      const raw: unknown = JSON.parse(e.dataTransfer.getData('text/plain'));
      if (!isDragData(raw)) return;

      if (raw.source === 'pair') {
        onSwapWithRest(raw.pairIndex, raw.position, raw.playerId);
      } else if (raw.source === 'sidebar') {
        onReplaceRestFromSidebar(raw.playerId);
      }
    } catch {
      // invalid drag data
    }
  };

  const rankStyles = restPlayer ? getRankStyles(restPlayer.rank) : null;
  const isSelected = selection?.source === 'rest';
  const hasOtherSelection = selection !== null && !isSelected;

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 ${
        isDragOver
          ? 'border-green-400 bg-green-50 ring-2 ring-green-300'
          : restLocked
            ? 'border-blue-200 bg-blue-50/50'
            : 'border-amber-200 bg-amber-50'
      }`}
    >
      {/* ロックボタン */}
      {restPlayer && (
        <button
          type="button"
          onClick={() => onToggleRestLock()}
          className={`shrink-0 rounded p-1 transition-colors ${
            restLocked
              ? 'text-blue-600 hover:text-blue-800'
              : 'text-gray-300 hover:text-gray-500'
          }`}
          aria-label={restLocked ? '休み固定を解除' : '休みを固定する'}
        >
          {restLocked ? (
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" />
            </svg>
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
              <path d="M10 2a5 5 0 00-5 5v2a2 2 0 00-2 2v5a2 2 0 002 2h10a2 2 0 002-2v-5a2 2 0 00-2-2H7V7a3 3 0 015.905-.75 1 1 0 001.937-.5A5.002 5.002 0 0010 2z" />
            </svg>
          )}
        </button>
      )}

      <div className="flex items-center gap-2">
        <span className="shrink-0 text-xs font-medium text-amber-700">休み</span>

        <div className={PLAYER_CARD_WIDTH}>
          {restPlayer ? (
            // 他の人の操作で休みの選手が替わったら，開いているメニューを閉じる
            <PreferenceMenu
              key={restPlayer.id}
              playerId={restPlayer.id}
              currentPreference={undefined}
              onRemoveParticipant={onRemoveParticipant}
            >
              <button
                type="button"
                draggable={!restLocked}
                onDragStart={handleDragStart}
                onClick={(e) => { e.stopPropagation(); onSelectRestPlayer(); }}
                className={`inline-flex w-full items-center justify-center truncate rounded-md border px-2 py-1 text-sm font-medium transition-colors ${
                  restLocked
                    ? `${rankStyles!.border} ${rankStyles!.bg} text-gray-900`
                    : isSelected
                      ? `${rankStyles!.bg} text-gray-900 border-blue-500 ring-2 ring-blue-400`
                      : hasOtherSelection
                        ? `${rankStyles!.border} ${rankStyles!.bg} text-gray-900 ring-1 ring-blue-300 cursor-pointer`
                        : `${rankStyles!.border} ${rankStyles!.bg} text-gray-900 cursor-grab active:cursor-grabbing hover:ring-1 hover:ring-gray-300`
                }`}
              >
                {restPlayer.name}
              </button>
            </PreferenceMenu>
          ) : (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onSelectRestPlayer(); }}
              className={`inline-flex w-full items-center justify-center truncate rounded-md border border-dashed px-2 py-1 text-xs ${
                isSelected
                  ? 'border-blue-500 bg-blue-50 text-blue-600 ring-2 ring-blue-400 cursor-pointer'
                  : hasOtherSelection
                    ? 'border-blue-300 bg-blue-50/50 text-blue-400 ring-1 ring-blue-300 cursor-pointer'
                    : 'border-amber-300 bg-amber-50/50 text-amber-400 cursor-pointer'
              }`}
            >
              {isSelected ? '選手をクリック' : hasOtherSelection ? 'ここをクリック' : '休みを選択'}
            </button>
          )}
        </div>
      </div>

      {restPlayer && !restLocked && (
        <button
          type="button"
          onClick={() => onSetRestPlayer(null)}
          className="shrink-0 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500"
          aria-label="休みを解除"
        >
          <CloseIcon />
        </button>
      )}
    </div>
  );
}

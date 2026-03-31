'use client';

import { useState } from 'react';

import { CONSECUTIVE_MATCH_NOTE } from '@/constants/match';
import { RANK_COLORS, RANKS, RANK_LABELS } from '@/constants/rank';
import type { Rank } from '@/constants/rank';

import type { MatchPair, MatchPlayer } from '../utils/types';
import type { PlayerSelection } from '../hooks/use-match-decision';

/** 級ごとのボーダー色 */
const RANK_BORDER_COLORS: Record<Rank, string> = {
  A: 'border-red-300',
  B: 'border-orange-300',
  C: 'border-yellow-300',
  D: 'border-green-300',
  E: 'border-cyan-300',
  F: 'border-blue-300',
};

/** 級の色を取得（ボーダー・背景用） */
function getRankStyles(rank: string) {
  const colors = RANK_COLORS[rank as Rank];
  if (!colors) return { bg: 'bg-gray-100', border: 'border-gray-300' };
  return { bg: colors.bg, border: RANK_BORDER_COLORS[rank as Rank] ?? 'border-gray-300' };
}

type MatchProposalViewProps = {
  pairs: MatchPair[];
  selection: PlayerSelection | null;
  onSelectPairPlayer: (pairIndex: number, position: 'player1' | 'player2', playerId: string) => void;
  onRemovePair?: (index: number) => void;
  onReplaceFromSidebar?: (pairIndex: number, position: 'player1' | 'player2', unmatchedPlayerId: string) => void;
  onSwap: (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => void;
  lockedIndices?: Set<number>;
  onToggleLock?: (index: number) => void;
};

/** 対戦ペア一覧表示コンポーネント */
export function MatchProposalView({
  pairs,
  selection,
  onSelectPairPlayer,
  onRemovePair,
  onReplaceFromSidebar,
  onSwap,
  lockedIndices,
  onToggleLock,
}: MatchProposalViewProps) {
  const isSelected = (pairIndex: number, position: 'player1' | 'player2') =>
    selection?.source === 'pair' &&
    selection.pairIndex === pairIndex &&
    selection.position === position;

  const hasSelection = selection !== null;

  if (pairs.length === 0) return null;

  return (
    <div className="space-y-2">
      {/* 級の色凡例 */}
      <div className="flex flex-wrap gap-1.5">
        {RANKS.map((rank) => {
          const colors = RANK_COLORS[rank];
          return (
            <span
              key={rank}
              className={`rounded px-1.5 py-0.5 text-xs font-medium ${colors.bg} ${colors.text}`}
            >
              {RANK_LABELS[rank]}
            </span>
          );
        })}
      </div>

      {pairs.map((pair, i) => {
        const isViolation = pair.note === CONSECUTIVE_MATCH_NOTE;
        const isLocked = lockedIndices?.has(i) ?? false;

        return (
          <div
            key={`pair-${i}`}
            className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 ${
              isViolation
                ? 'border-red-300 bg-red-50'
                : isLocked
                  ? 'border-blue-200 bg-blue-50/50'
                  : 'border-gray-200 bg-white'
            }`}
          >
            {onToggleLock && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onToggleLock(i); }}
                className={`shrink-0 rounded p-1 transition-colors ${
                  isLocked
                    ? 'text-blue-600 hover:text-blue-800'
                    : 'text-gray-300 hover:text-gray-500'
                }`}
                aria-label={isLocked ? '固定を解除' : '固定する'}
              >
                {isLocked ? (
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
            <div className="flex flex-1 items-center gap-2">
              <div className="w-[6.5rem] text-right">
                <DraggablePlayerCard
                  player={pair.player1}
                  pairIndex={i}
                  position="player1"
                  isSelected={isSelected(i, 'player1')}
                  isSwapTarget={hasSelection && !isSelected(i, 'player1')}
                  disabled={isLocked}
                  onClick={() => onSelectPairPlayer(i, 'player1', pair.player1.id)}
                  onSwap={onSwap}
                  onReplaceFromSidebar={onReplaceFromSidebar}
                />
              </div>
              <span className="shrink-0 text-xs text-gray-400">vs</span>
              <div className="w-[6.5rem]">
                <DraggablePlayerCard
                  player={pair.player2}
                  pairIndex={i}
                  position="player2"
                  isSelected={isSelected(i, 'player2')}
                  isSwapTarget={hasSelection && !isSelected(i, 'player2')}
                  disabled={isLocked}
                  onClick={() => onSelectPairPlayer(i, 'player2', pair.player2.id)}
                  onSwap={onSwap}
                  onReplaceFromSidebar={onReplaceFromSidebar}
                />
              </div>
            </div>
            <span className="shrink-0 text-xs text-gray-500">
              級差{pair.rankDiff}
            </span>
            {isViolation && (
              <span className="shrink-0 text-xs font-medium text-red-600">
                {pair.note}
              </span>
            )}
            {onRemovePair && !isLocked && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onRemovePair(i); }}
                className="shrink-0 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500"
                aria-label="ペアを解除"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

type DraggablePlayerCardProps = {
  player: MatchPlayer;
  pairIndex: number;
  position: 'player1' | 'player2';
  isSelected: boolean;
  isSwapTarget: boolean;
  disabled?: boolean;
  onClick: () => void;
  onSwap: (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => void;
  onReplaceFromSidebar?: (pairIndex: number, position: 'player1' | 'player2', unmatchedPlayerId: string) => void;
};

function DraggablePlayerCard({
  player,
  pairIndex,
  position,
  isSelected,
  isSwapTarget,
  disabled,
  onClick,
  onSwap,
  onReplaceFromSidebar,
}: DraggablePlayerCardProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const rankStyles = getRankStyles(player.rank);

  const handleDragStart = (e: React.DragEvent) => {
    e.dataTransfer.setData(
      'text/plain',
      JSON.stringify({ playerId: player.id, source: 'pair', pairIndex, position }),
    );
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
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
      const data = JSON.parse(e.dataTransfer.getData('text/plain'));
      if (data.playerId === player.id) return;

      if (data.source === 'sidebar' && onReplaceFromSidebar) {
        onReplaceFromSidebar(pairIndex, position, data.playerId);
      } else if (data.source === 'pair') {
        onSwap(data.pairIndex, data.position, player.id);
      }
    } catch {
      // invalid drag data
    }
  };

  if (disabled) {
    return (
      <span className={`inline-flex w-full items-center justify-center truncate rounded-md border px-2 py-1 text-xs font-medium ${rankStyles.border} ${rankStyles.bg} text-gray-900`}>
        {player.name}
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
      className={`inline-flex w-full items-center justify-center truncate rounded-md border px-2 py-1 text-xs font-medium transition-colors cursor-grab active:cursor-grabbing ${rankStyles.bg} text-gray-900 ${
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
    </button>
  );
}

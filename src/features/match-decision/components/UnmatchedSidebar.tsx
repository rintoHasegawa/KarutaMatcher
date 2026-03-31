'use client';

import { useState } from 'react';

import { RankBadge } from '@/components/ui/RankBadge';

import type { MatchPlayer, DragData } from '../utils/types';
import { isDragData } from '../utils/types';
import type { PlayerSelection } from '../hooks/use-match-decision';

type UnmatchedSidebarProps = {
  unmatchedPlayers: MatchPlayer[];
  selection: PlayerSelection | null;
  restPlayer: MatchPlayer | null;
  isOdd: boolean;
  selectedPlayers: MatchPlayer[];
  onSelectPlayer: (playerId: string) => void;
  onClearSelection: () => void;
  onSetRestPlayer: (player: MatchPlayer | null) => void;
  onReplaceFromPair?: (pairIndex: number, position: 'player1' | 'player2', sidebarPlayerId: string) => void;
};

/** 左サイドバー: 未対戦の参加者一覧 */
export function UnmatchedSidebar({
  unmatchedPlayers,
  selection,
  restPlayer,
  isOdd,
  selectedPlayers,
  onSelectPlayer,
  onClearSelection,
  onSetRestPlayer,
  onReplaceFromPair,
}: UnmatchedSidebarProps) {
  const restCandidates = selectedPlayers;
  const pendingPlayerId = selection?.source === 'sidebar' ? selection.playerId : null;
  const hasPairSelection = selection?.source === 'pair';

  const handleDragStart = (e: React.DragEvent, playerId: string) => {
    const dragData: DragData = { playerId, source: 'sidebar' };
    e.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    e.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div className="rounded-lg border border-gray-200 bg-white">
      <div className="border-b border-gray-200 px-3 py-2">
        <h2 className="text-sm font-semibold text-gray-800">
          未対戦（{unmatchedPlayers.length}名）
        </h2>
      </div>

      {/* 奇数時の休み選手 */}
      {isOdd && (
        <div className="border-b border-gray-200 px-3 py-2">
          {restPlayer ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-amber-700">休み:</span>
              <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">
                {restPlayer.name}
              </span>
              <button
                type="button"
                onClick={() => onSetRestPlayer(null)}
                className="text-xs text-gray-400 hover:text-red-500"
              >
                解除
              </button>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-xs font-medium text-amber-700">
                奇数です。休み選手を選択:
              </p>
              <select
                value=""
                onChange={(e) => {
                  const player = restCandidates.find((p) => p.id === e.target.value) ?? null;
                  onSetRestPlayer(player);
                }}
                className="w-full rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs"
              >
                <option value="">選択...</option>
                {restCandidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}（{p.rank}級）
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* 選手一覧 */}
      <div className="max-h-[60vh] overflow-y-auto p-2">
        {unmatchedPlayers.length === 0 ? (
          <p className="py-4 text-center text-xs text-gray-400">
            全員対戦済みです
          </p>
        ) : (
          <div className="space-y-1">
            {unmatchedPlayers.map((player) => (
              <SidebarPlayerCard
                key={player.id}
                player={player}
                isPending={player.id === pendingPlayerId}
                isSwapTarget={hasPairSelection}
                onSelect={() => onSelectPlayer(player.id)}
                onDragStart={(e) => handleDragStart(e, player.id)}
                onReplaceFromPair={onReplaceFromPair}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

type SidebarPlayerCardProps = {
  player: MatchPlayer;
  isPending: boolean;
  isSwapTarget: boolean;
  onSelect: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onReplaceFromPair?: (pairIndex: number, position: 'player1' | 'player2', sidebarPlayerId: string) => void;
};

function SidebarPlayerCard({
  player,
  isPending,
  isSwapTarget,
  onSelect,
  onDragStart,
  onReplaceFromPair,
}: SidebarPlayerCardProps) {
  const [isDragOver, setIsDragOver] = useState(false);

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

    if (!onReplaceFromPair) return;

    try {
      const raw: unknown = JSON.parse(e.dataTransfer.getData('text/plain'));
      if (!isDragData(raw)) return;
      if (raw.source === 'pair') {
        onReplaceFromPair(raw.pairIndex, raw.position, player.id);
      }
    } catch {
      // invalid drag data
    }
  };

  return (
    <button
      type="button"
      draggable
      onClick={(e) => { e.stopPropagation(); onSelect(); }}
      onDragStart={onDragStart}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm transition-colors cursor-grab active:cursor-grabbing ${
        isDragOver
          ? 'border border-green-500 bg-green-100 text-green-800 ring-2 ring-green-200'
          : isPending
            ? 'border border-blue-500 bg-blue-100 text-blue-800 ring-2 ring-blue-300'
            : isSwapTarget
              ? 'text-gray-700 hover:bg-blue-50 border border-blue-200'
              : 'text-gray-700 hover:bg-blue-50'
      }`}
    >
      <span className="flex-1 truncate font-medium">{player.name}</span>
      <RankBadge rank={player.rank} />
    </button>
  );
}

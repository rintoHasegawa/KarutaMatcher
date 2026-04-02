'use client';

import { useState, useMemo } from 'react';

import { RankBadge } from '@/components/ui/RankBadge';
import { RANK_VALUES } from '@/constants/match';
import { SORT_FIELDS } from '@/constants/sort';
import type { SortField } from '@/constants/sort';

import type { MatchPlayer, DragData } from '../utils/types';
import { isDragData } from '../utils/types';
import type { PlayerSelection } from '../hooks/use-match-decision';

type UnmatchedSidebarProps = {
  unmatchedPlayers: MatchPlayer[];
  selection: PlayerSelection | null;
  restPlayer: MatchPlayer | null;
  restLocked?: boolean;
  isOdd: boolean;
  selectedPlayers: MatchPlayer[];
  sortOrder?: SortField[];
  onSelectPlayer: (playerId: string) => void;
  onClearSelection: () => void;
  onSetRestPlayer: (player: MatchPlayer | null) => void;
  onToggleRestLock?: () => void;
  onReplaceFromPair?: (pairIndex: number, position: 'player1' | 'player2', sidebarPlayerId: string) => void;
};

/** 左サイドバー: 未対戦の参加者一覧 */
export function UnmatchedSidebar({
  unmatchedPlayers,
  selection,
  restPlayer,
  restLocked = false,
  isOdd,
  selectedPlayers,
  sortOrder,
  onSelectPlayer,
  onClearSelection,
  onSetRestPlayer,
  onToggleRestLock,
  onReplaceFromPair,
}: UnmatchedSidebarProps) {
  const restCandidates = selectedPlayers;
  const pendingPlayerId = selection?.source === 'sidebar' ? selection.playerId : null;
  const hasPairSelection = selection?.source === 'pair';
  const [sortField, setSortField] = useState<SortField>(sortOrder?.[0] ?? 'name');

  const sortedPlayers = useMemo(() => {
    return [...unmatchedPlayers].sort((a, b) => {
      switch (sortField) {
        case 'rank':
          return (RANK_VALUES[a.rank] ?? 0) - (RANK_VALUES[b.rank] ?? 0);
        case 'grade':
          return (a.gradeSortOrder ?? Infinity) - (b.gradeSortOrder ?? Infinity);
        default:
          return a.name_kana.localeCompare(b.name_kana);
      }
    });
  }, [unmatchedPlayers, sortField]);

  const handleDragStart = (e: React.DragEvent, playerId: string) => {
    const dragData: DragData = { playerId, source: 'sidebar' };
    e.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    e.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div className="rounded-lg border border-gray-200 bg-white">
      <div className="flex items-center justify-between border-b border-gray-200 px-3 py-2">
        <h2 className="text-sm font-semibold text-gray-800">
          未対戦（{unmatchedPlayers.length}名）
        </h2>
        <select
          value={sortField}
          onChange={(e) => setSortField(e.target.value as SortField)}
          className="rounded border border-gray-300 px-1.5 py-0.5 text-xs"
        >
          {(sortOrder ?? SORT_FIELDS.map((f) => f.value)).map((field) => {
            const opt = SORT_FIELDS.find((f) => f.value === field);
            return (
              <option key={field} value={field}>
                {opt?.label ?? field}
              </option>
            );
          })}
        </select>
      </div>

      {/* 奇数時の休み選手 */}
      {isOdd && (
        <div className={`border-b px-3 py-2 ${restLocked ? 'border-blue-200 bg-blue-50/50' : 'border-gray-200'}`}>
          {restPlayer ? (
            <div className="flex items-center gap-2">
              {onToggleRestLock && (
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
              <span className="text-xs text-amber-700">休み:</span>
              <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">
                {restPlayer.name}
              </span>
              {!restLocked && (
                <button
                  type="button"
                  onClick={() => onSetRestPlayer(null)}
                  className="text-xs text-gray-400 hover:text-red-500"
                >
                  解除
                </button>
              )}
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
            {sortedPlayers.map((player) => (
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

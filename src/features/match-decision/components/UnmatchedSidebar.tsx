'use client';

import { useState, useMemo } from 'react';

import { CloseIcon } from '@/components/icons/CloseIcon';
import { RankBadge } from '@/components/ui/RankBadge';
import { SORT_FIELDS } from '@/constants/sort';
import type { SortField } from '@/constants/sort';

import type { MatchPlayer, MatchPreference, PreferenceMap, DragData } from '../utils/types';
import { isDragData } from '../utils/types';
import { acceptPlayerDragOver } from '../utils/pair-drag';
import { sortPlayers } from '../utils/player-order';
import type { PlayerSelection } from '../hooks/use-match-decision';
import { PreferenceMenu, PreferenceBadge } from './PreferenceSelector';

type UnmatchedSidebarProps = {
  unmatchedPlayers: MatchPlayer[];
  /** 参加者の人数（0 人のときに参加者を選ぶ案内を出す） */
  participantCount?: number;
  selection: PlayerSelection | null;
  sortOrder?: SortField[];
  preferences: PreferenceMap;
  onSelectPlayer: (playerId: string) => void;
  onSetPreference: (playerId: string, preference: MatchPreference | null) => void;
  onReplaceFromPair?: (
    pairIndex: number,
    position: 'player1' | 'player2',
    sidebarPlayerId: string,
    draggedPlayerId?: string,
  ) => void;
  /** 選手を参加から外す（渡すとカードに × を出す） */
  onRemoveParticipant?: (playerId: string) => void;
};

/** 左サイドバー: 未対戦の参加者一覧 */
export function UnmatchedSidebar({
  unmatchedPlayers,
  participantCount,
  selection,
  sortOrder,
  preferences,
  onSelectPlayer,
  onSetPreference,
  onReplaceFromPair,
  onRemoveParticipant,
}: UnmatchedSidebarProps) {
  const pendingPlayerId = selection?.source === 'sidebar' ? selection.playerId : null;
  const hasPairSelection = selection?.source === 'pair';
  const [sortField, setSortField] = useState<SortField>(sortOrder?.[0] ?? 'name');

  const sortedPlayers = useMemo(() => sortPlayers(unmatchedPlayers, sortField), [unmatchedPlayers, sortField]);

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

      {/* 選手一覧 */}
      <div className="max-h-[60vh] overflow-y-auto p-2">
        {unmatchedPlayers.length === 0 ? (
          <p className="py-4 text-center text-xs text-gray-500">
            {participantCount === 0
              ? '参加者がいません。上の検索欄か「一覧から選ぶ」で追加してください'
              : '全員対戦済みです'}
          </p>
        ) : (
          <div className="space-y-1">
            {sortedPlayers.map((player) => (
              <SidebarPlayerCard
                key={player.id}
                player={player}
                isPending={player.id === pendingPlayerId}
                isSwapTarget={hasPairSelection}
                currentPreference={preferences.get(player.id)}
                onSelect={() => onSelectPlayer(player.id)}
                onDragStart={(e) => handleDragStart(e, player.id)}
                onSetPreference={onSetPreference}
                onReplaceFromPair={onReplaceFromPair}
                onRemoveParticipant={onRemoveParticipant}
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
  currentPreference: MatchPreference | undefined;
  onSelect: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onSetPreference: (playerId: string, preference: MatchPreference | null) => void;
  onReplaceFromPair?: (
    pairIndex: number,
    position: 'player1' | 'player2',
    sidebarPlayerId: string,
    draggedPlayerId?: string,
  ) => void;
  /** 選手を参加から外す（渡すとカードに × を出す） */
  onRemoveParticipant?: (playerId: string) => void;
};

function SidebarPlayerCard({
  player,
  isPending,
  isSwapTarget,
  currentPreference,
  onSelect,
  onDragStart,
  onSetPreference,
  onReplaceFromPair,
  onRemoveParticipant,
}: SidebarPlayerCardProps) {
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDragOver = (e: React.DragEvent) => {
    if (acceptPlayerDragOver(e)) setIsDragOver(true);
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
        onReplaceFromPair(raw.pairIndex, raw.position, player.id, raw.playerId);
      }
    } catch {
      // invalid drag data
    }
  };

  return (
    <PreferenceMenu
      playerId={player.id}
      currentPreference={currentPreference}
      onSetPreference={onSetPreference}
      onRemoveParticipant={onRemoveParticipant}
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          draggable
          onClick={(e) => { e.stopPropagation(); onSelect(); }}
          onDragStart={onDragStart}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm transition-colors cursor-grab active:cursor-grabbing ${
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
          {currentPreference && <PreferenceBadge preference={currentPreference} />}
          <RankBadge rank={player.rank} />
        </button>
        {onRemoveParticipant && (
          <button
            type="button"
            onClick={() => onRemoveParticipant(player.id)}
            className="shrink-0 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500"
            aria-label={`${player.name}を参加から外す`}
            title="参加から外す"
          >
            <CloseIcon />
          </button>
        )}
      </div>
    </PreferenceMenu>
  );
}

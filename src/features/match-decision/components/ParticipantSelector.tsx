'use client';

import { useState, useMemo } from 'react';

import { Button } from '@/components/ui/Button';
import { RANK_VALUES } from '@/constants/match';
import { PARTICIPANT_SORT_FIELDS } from '@/constants/match';
import type { ParticipantSortField } from '@/constants/match';
import { RankBadge } from '@/components/ui/RankBadge';

import type { MatchPlayer } from '../utils/types';

type SortOrder = 'asc' | 'desc';

type ParticipantSelectorProps = {
  players: MatchPlayer[];
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
};

/** 参加者選択エリア（左右パネル形式） */
export function ParticipantSelector({
  players,
  selectedIds,
  onToggle,
  onSelectAll,
  onDeselectAll,
}: ParticipantSelectorProps) {
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<ParticipantSortField>('name');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');

  const sortPlayers = (list: MatchPlayer[]) => {
    const direction = sortOrder === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortField) {
        case 'rank':
          return ((RANK_VALUES[a.rank] ?? 0) - (RANK_VALUES[b.rank] ?? 0)) * direction;
        case 'grade':
          return (a.grade_option_id ?? '').localeCompare(b.grade_option_id ?? '') * direction;
        default:
          return a.name.localeCompare(b.name) * direction;
      }
    });
  };

  const { unselectedPlayers, selectedPlayers } = useMemo(() => {
    const unselected: MatchPlayer[] = [];
    const selected: MatchPlayer[] = [];

    for (const p of players) {
      if (selectedIds.has(p.id)) {
        selected.push(p);
      } else {
        unselected.push(p);
      }
    }

    let filteredUnselected = unselected;
    let filteredSelected = selected;

    if (search) {
      const term = search.toLowerCase();
      filteredUnselected = filteredUnselected.filter((p) =>
        p.name.toLowerCase().includes(term),
      );
      filteredSelected = filteredSelected.filter((p) =>
        p.name.toLowerCase().includes(term),
      );
    }

    return {
      unselectedPlayers: sortPlayers(filteredUnselected),
      selectedPlayers: sortPlayers(filteredSelected),
    };
  }, [players, selectedIds, search, sortField, sortOrder]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <input
          type="text"
          placeholder="選手を検索..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="flex-1 rounded-md border border-gray-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <select
          value={sortField}
          onChange={(e) => setSortField(e.target.value as ParticipantSortField)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
        >
          {PARTICIPANT_SORT_FIELDS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
          className="whitespace-nowrap rounded-md border border-gray-300 px-2 py-1.5 text-sm hover:bg-gray-50"
          aria-label={sortOrder === 'asc' ? '昇順' : '降順'}
        >
          {sortOrder === 'asc' ? '↑ 昇順' : '↓ 降順'}
        </button>
      </div>

      <div className="flex gap-2">
        <Button variant="ghost" onClick={onSelectAll} className="text-xs">
          全選択
        </Button>
        <Button variant="ghost" onClick={onDeselectAll} className="text-xs">
          全解除
        </Button>
        <span className="ml-auto text-xs text-gray-500">
          {selectedIds.size} / {players.length} 人選択中
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {/* 左パネル: 未参加 */}
        <div className="rounded-lg border border-gray-200 bg-white">
          <div className="border-b border-gray-200 px-3 py-2">
            <h3 className="text-sm font-medium text-gray-600">
              未参加（{unselectedPlayers.length}）
            </h3>
          </div>
          <div className="max-h-64 overflow-y-auto p-2">
            {unselectedPlayers.length === 0 ? (
              <p className="py-4 text-center text-xs text-gray-400">
                {search ? '該当する選手がいません' : '全員参加済みです'}
              </p>
            ) : (
              <div className="space-y-1">
                {unselectedPlayers.map((player) => (
                  <button
                    key={player.id}
                    type="button"
                    onClick={() => onToggle(player.id)}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm text-gray-700 transition-colors hover:bg-blue-50"
                  >
                    <span className="font-medium">{player.name}</span>
                    {player.gradeLabel && (
                      <span className="text-xs text-gray-400">{player.gradeLabel}</span>
                    )}
                    <RankBadge rank={player.rank} className="ml-auto" />
                    <span className="text-xs text-blue-400">+</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 右パネル: 参加 */}
        <div className="rounded-lg border border-blue-200 bg-blue-50/50">
          <div className="border-b border-blue-200 px-3 py-2">
            <h3 className="text-sm font-medium text-blue-700">
              参加（{selectedIds.size}）
            </h3>
          </div>
          <div className="max-h-64 overflow-y-auto p-2">
            {selectedPlayers.length === 0 ? (
              <p className="py-4 text-center text-xs text-gray-400">
                {search ? '該当する選手がいません' : '選手を選択してください'}
              </p>
            ) : (
              <div className="space-y-1">
                {selectedPlayers.map((player) => (
                  <button
                    key={player.id}
                    type="button"
                    onClick={() => onToggle(player.id)}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm text-blue-800 transition-colors hover:bg-blue-100"
                  >
                    <span className="font-medium">{player.name}</span>
                    {player.gradeLabel && (
                      <span className="text-xs text-blue-400">{player.gradeLabel}</span>
                    )}
                    <RankBadge rank={player.rank} className="ml-auto" />
                    <span className="text-xs text-red-400">-</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

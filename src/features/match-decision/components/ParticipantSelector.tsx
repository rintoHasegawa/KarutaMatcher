'use client';

import { useState, useMemo } from 'react';

import { Button } from '@/components/ui/Button';
import { RANK_VALUES } from '@/constants/match';
import { PARTICIPANT_SORT_OPTIONS } from '@/constants/match';

import type { MatchPlayer } from '../utils/types';

import { PlayerCard } from './PlayerCard';

type ParticipantSelectorProps = {
  players: MatchPlayer[];
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
};

/** 参加者選択エリア（カード形式、検索・並べ替え機能付き） */
export function ParticipantSelector({
  players,
  selectedIds,
  onToggle,
  onSelectAll,
  onDeselectAll,
}: ParticipantSelectorProps) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('name_asc');

  const filteredPlayers = useMemo(() => {
    let result = players;

    if (search) {
      const term = search.toLowerCase();
      result = result.filter((p) => p.name.toLowerCase().includes(term));
    }

    result = [...result].sort((a, b) => {
      switch (sort) {
        case 'name_desc':
          return b.name.localeCompare(a.name);
        case 'rank_asc':
          return (RANK_VALUES[a.rank] ?? 0) - (RANK_VALUES[b.rank] ?? 0);
        case 'rank_desc':
          return (RANK_VALUES[b.rank] ?? 0) - (RANK_VALUES[a.rank] ?? 0);
        default:
          return a.name.localeCompare(b.name);
      }
    });

    return result;
  }, [players, search, sort]);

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
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
        >
          {PARTICIPANT_SORT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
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

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {filteredPlayers.map((player) => (
          <PlayerCard
            key={player.id}
            id={player.id}
            name={player.name}
            rank={player.rank}
            selected={selectedIds.has(player.id)}
            onToggle={onToggle}
          />
        ))}
      </div>
    </div>
  );
}

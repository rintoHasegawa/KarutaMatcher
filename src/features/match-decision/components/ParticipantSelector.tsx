'use client';

import { useState, useMemo } from 'react';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ATTENDANCE_ANSWER, type AttendanceAnswer } from '@/constants/attendance';
import { RANK_VALUES } from '@/constants/match';
import { ACTIVE_FILTER_OPTIONS, PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import type { ActiveFilter } from '@/constants/player';
import { SORT_FIELDS } from '@/constants/sort';
import type { SortField } from '@/constants/sort';
import { RankBadge } from '@/components/ui/RankBadge';
import { createPlayerKeywordMatcher } from '@/utils/player-search';

import type { MatchPlayer } from '../utils/types';

type ParticipantSelectorProps = {
  players: MatchPlayer[];
  selectedIds: Set<string>;
  sortOrder?: SortField[];
  onToggle: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
  onDeselectAll: () => void;
  /** 選んだ出欠（調整さん）の時間帯での回答（選手 ID → 回答）．○・△ の印を付ける */
  attendanceMarks?: Map<string, AttendanceAnswer>;
};

/** 出欠の回答の印（○・△ だけ出す．× と未回答は空欄．列を揃えるため幅は固定） */
function AttendanceMark({ answer }: { answer: AttendanceAnswer | undefined }) {
  if (answer === ATTENDANCE_ANSWER.YES) {
    return <span className="w-[1em] text-center text-xs font-bold text-green-700" title="出欠: ○">○</span>;
  }
  if (answer === ATTENDANCE_ANSWER.MAYBE) {
    return <span className="w-[1em] text-center text-xs font-bold text-amber-600" title="出欠: △">△</span>;
  }
  return <span className="w-[1em]" aria-hidden="true" />;
}

/** 選手リストを指定フィールドで並べ替える（元配列は変更しない） */
function sortPlayers(list: MatchPlayer[], sortField: SortField): MatchPlayer[] {
  return [...list].sort((a, b) => {
    switch (sortField) {
      case 'rank':
        return (RANK_VALUES[a.rank] ?? 0) - (RANK_VALUES[b.rank] ?? 0);
      case 'grade':
        return (a.gradeSortOrder ?? Infinity) - (b.gradeSortOrder ?? Infinity);
      default:
        return a.name_kana.localeCompare(b.name_kana);
    }
  });
}

/** 参加者選択エリア（左右パネル形式） */
export function ParticipantSelector({
  players,
  selectedIds,
  sortOrder,
  onToggle,
  onSelectAll,
  onDeselectAll,
  attendanceMarks,
}: ParticipantSelectorProps) {
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>(sortOrder?.[0] ?? 'name');
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('active');

  // sortOrder プロップの先頭が変わったら sortField を追従させる（レンダー中の調整）
  const desiredSortField = sortOrder?.[0];
  const [prevSortField, setPrevSortField] = useState(desiredSortField);
  if (desiredSortField !== prevSortField) {
    setPrevSortField(desiredSortField);
    if (desiredSortField) setSortField(desiredSortField);
  }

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

    // 未選択パネルにアクティブフィルタを適用（選択済みは常に表示）
    let filteredUnselected = unselected;
    if (activeFilter === 'active') {
      filteredUnselected = filteredUnselected.filter((p) => p.is_active);
    } else if (activeFilter === 'inactive') {
      filteredUnselected = filteredUnselected.filter((p) => !p.is_active);
    }

    let filteredSelected = selected;

    if (search) {
      const matchesKeyword = createPlayerKeywordMatcher(search);
      filteredUnselected = filteredUnselected.filter(matchesKeyword);
      filteredSelected = filteredSelected.filter(matchesKeyword);
    }

    return {
      unselectedPlayers: sortPlayers(filteredUnselected, sortField),
      selectedPlayers: sortPlayers(filteredSelected, sortField),
    };
  }, [players, selectedIds, search, sortField, activeFilter]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="participant-search"
          placeholder={PLAYER_SEARCH_PLACEHOLDER}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="flex-1"
        />
        <select
          value={sortField}
          onChange={(e) => setSortField(e.target.value as SortField)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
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
        <select
          value={activeFilter}
          onChange={(e) => setActiveFilter(e.target.value as ActiveFilter)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
        >
          {ACTIVE_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => onSelectAll(unselectedPlayers.map((p) => p.id))} className="text-xs">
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
                    <span className="w-[8.5em] truncate font-medium">{player.name}</span>
                    {attendanceMarks && <AttendanceMark answer={attendanceMarks.get(player.id)} />}
                    <span className="w-[5.5em] text-xs text-gray-600">{player.gradeLabel ?? ''}</span>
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
                    <span className="w-[8.5em] truncate font-medium">{player.name}</span>
                    {attendanceMarks && <AttendanceMark answer={attendanceMarks.get(player.id)} />}
                    <span className="w-[5.5em] text-xs text-blue-600">{player.gradeLabel ?? ''}</span>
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

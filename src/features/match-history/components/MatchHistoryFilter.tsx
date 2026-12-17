'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import type { HistoryFilter } from '../utils/types';

type MatchHistoryFilterProps = {
  filter: HistoryFilter;
  onFilterChange: (filter: HistoryFilter) => void;
};

/** 対戦履歴のフィルター（日付範囲・選手名） */
export function MatchHistoryFilter({ filter, onFilterChange }: MatchHistoryFilterProps) {
  const [local, setLocal] = useState<HistoryFilter>(filter);

  const handleApply = () => {
    onFilterChange(local);
  };

  const handleReset = () => {
    const empty: HistoryFilter = { dateFrom: '', dateTo: '', playerName: '' };
    setLocal(empty);
    onFilterChange(empty);
  };

  return (
    <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <div className="flex flex-wrap items-end gap-4">
        <Input
          id="date-from"
          label="開始日"
          type="date"
          value={local.dateFrom}
          onChange={(e) => setLocal({ ...local, dateFrom: e.target.value })}
        />
        <Input
          id="date-to"
          label="終了日"
          type="date"
          value={local.dateTo}
          onChange={(e) => setLocal({ ...local, dateTo: e.target.value })}
        />
        <Input
          id="player-name"
          label="選手名"
          placeholder={PLAYER_SEARCH_PLACEHOLDER}
          value={local.playerName}
          onChange={(e) => setLocal({ ...local, playerName: e.target.value })}
        />
        <div className="flex gap-2">
          <Button onClick={handleApply}>検索</Button>
          <Button variant="secondary" onClick={handleReset}>
            リセット
          </Button>
        </div>
      </div>
    </div>
  );
}

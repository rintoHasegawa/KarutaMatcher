'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import type { DateRange } from '@/utils/month';

import { EMPTY_HISTORY_FILTER, normalizeHistoryFilter } from '../utils/history-filter-query';
import type { HistoryFilter } from '../utils/types';
import { MonthNavigator } from './MonthNavigator';

type MatchHistoryFilterProps = {
  filter: HistoryFilter;
  onFilterChange: (filter: HistoryFilter) => void;
};

/** 対戦履歴のフィルター（月・日付範囲・選手名） */
export function MatchHistoryFilter({ filter, onFilterChange }: MatchHistoryFilterProps) {
  const [local, setLocal] = useState<HistoryFilter>(filter);
  const [prevFilter, setPrevFilter] = useState<HistoryFilter>(filter);

  // URL の変化などでこの欄の外から条件が変わったら，入力欄も合わせる（入力途中の選手名は残す）
  if (filter !== prevFilter) {
    setPrevFilter(filter);
    setLocal({
      ...filter,
      playerName: local.playerName === prevFilter.playerName ? filter.playerName : local.playerName,
    });
  }

  const handleApply = () => {
    const next = normalizeHistoryFilter(local);
    setLocal(next);
    onFilterChange(next);
  };

  const handleReset = () => {
    setLocal(EMPTY_HISTORY_FILTER);
    onFilterChange(EMPTY_HISTORY_FILTER);
  };

  // 入力途中の選手名は欄に残すだけにして，「検索」を押すまで条件に入れない
  const handleRangeChange = (range: DateRange) => {
    setLocal({ ...local, ...range });
    onFilterChange({ ...filter, ...range });
  };

  return (
    <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <div className="mb-4">
        <MonthNavigator range={local} onRangeChange={handleRangeChange} />
      </div>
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

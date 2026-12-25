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

/** 対戦履歴のフィルター（月・日付範囲・選手名・未記録のみ） */
export function MatchHistoryFilter({ filter, onFilterChange }: MatchHistoryFilterProps) {
  const [local, setLocal] = useState<HistoryFilter>(filter);
  const [prevFilter, setPrevFilter] = useState<HistoryFilter>(filter);

  // URL の変化などでこの欄の外から条件が変わったら，入力欄も合わせる（入力途中の選手名は残す）．
  // 期間が変わっていなければ入力途中の日付も残す（未記録のチェックを切り替えただけで消さないため）
  if (filter !== prevFilter) {
    const isRangeChanged = filter.dateFrom !== prevFilter.dateFrom || filter.dateTo !== prevFilter.dateTo;
    const range = isRangeChanged ? filter : local;
    setPrevFilter(filter);
    setLocal({
      ...filter,
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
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

  // 月の操作と同じく押した時点で反映する．入力途中の日付・選手名は「検索」を押すまで条件に入れない
  const handleUnrecordedOnlyChange = (unrecordedOnly: boolean) => {
    setLocal({ ...local, unrecordedOnly });
    onFilterChange(normalizeHistoryFilter({ ...filter, unrecordedOnly }));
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
      <div className="mt-4 flex items-center gap-2">
        <input
          id="unrecorded-only"
          type="checkbox"
          checked={local.unrecordedOnly ?? false}
          onChange={(e) => handleUnrecordedOnlyChange(e.target.checked)}
          className="h-4 w-4 rounded border-gray-300"
        />
        <label htmlFor="unrecorded-only" className="text-sm font-medium text-gray-700">
          結果が未記録の対戦だけ
        </label>
      </div>
    </div>
  );
}

'use client';

import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import { ActionButton } from '@personal/components/ActionButton';
import { EmptyMessage } from '@personal/components/EmptyMessage';
import { FilterBar } from '@personal/components/FilterBar';
import { MatchList } from '@personal/components/MatchList';
import { NoMatches } from '@personal/components/NoMatches';
import { SearchInput } from '@personal/components/SearchInput';
import { SegmentedControl } from '@personal/components/SegmentedControl';
import { HISTORY_DAYS_PER_PAGE } from '@personal/constants/records';
import { useRecords } from '@personal/contexts/records-context';
import { useScreenState } from '@personal/contexts/screen-state-context';
import { formatDate, formatWinLoss } from '@personal/utils/format';
import { filterHistory, RESULT_FILTER_OPTIONS } from '@personal/utils/history-filter';
import { groupByDay } from '@personal/utils/practice-days';
import { summarize } from '@personal/utils/summary';

/** 対戦履歴の画面（日付ごとにまとめる） */
export function HistoryScreen() {
  const { records, matches, rests } = useRecords();
  const [{ result, keyword, visibleDays }, update] = useScreenState('history');

  const isFiltered = result !== 'all' || keyword.trim() !== '';
  const filtered = filterHistory(matches, records.opponents, { result, keyword });
  // 休みには相手も勝敗も無いので，絞り込んだときは出さない
  const days = groupByDay(filtered, isFiltered ? [] : rests);

  return (
    <>
      <h1 className="sr-only">対戦履歴</h1>
      <FilterBar />
      <SearchInput
        label="相手の名前で探す"
        placeholder={`相手（${PLAYER_SEARCH_PLACEHOLDER}）`}
        value={keyword}
        onChange={(value) => update({ keyword: value })}
      />
      <SegmentedControl
        label="勝敗で絞り込む"
        options={RESULT_FILTER_OPTIONS}
        value={result}
        onChange={(value) => update({ result: value })}
      />
      {matches.length === 0 && days.length === 0 ? (
        <NoMatches />
      ) : days.length === 0 ? (
        <EmptyMessage>条件に合う対戦はありません。</EmptyMessage>
      ) : (
        <>
          <p role="status" className="text-sm text-gray-600">
            {filtered.length}試合（{formatWinLoss(summarize(filtered))}）
          </p>
          {days.slice(0, visibleDays).map((day) => (
            <section
              key={day.date}
              className="rounded-xl border border-gray-200 bg-surface px-4 pt-3 pb-1"
            >
              <div className="flex items-baseline justify-between gap-2 border-b border-gray-200 pb-2">
                <h2 className="text-sm font-bold">{formatDate(day.date)}</h2>
                {day.matches.length > 0 && (
                  <span className="shrink-0 text-xs text-gray-600">
                    {formatWinLoss(summarize(day.matches))}
                  </span>
                )}
              </div>
              <MatchList matches={day.matches} rests={day.rests} />
            </section>
          ))}
          {days.length > visibleDays && (
            <ActionButton
              variant="secondary"
              className="w-full"
              onClick={() => update({ visibleDays: visibleDays + HISTORY_DAYS_PER_PAGE })}
            >
              前の対戦も見る（残り{days.length - visibleDays}日）
            </ActionButton>
          )}
        </>
      )}
    </>
  );
}

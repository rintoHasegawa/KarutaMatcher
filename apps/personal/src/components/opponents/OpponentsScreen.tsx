'use client';

import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import { ActionButton } from '@personal/components/ActionButton';
import { Card } from '@personal/components/Card';
import { EmptyMessage } from '@personal/components/EmptyMessage';
import { FilterBar } from '@personal/components/FilterBar';
import { NoMatches } from '@personal/components/NoMatches';
import { SearchInput } from '@personal/components/SearchInput';
import { MIN_MATCHES_FOR_AFFINITY, OPPONENTS_PER_PAGE } from '@personal/constants/records';
import { useRecords } from '@personal/contexts/records-context';
import { useScreenState } from '@personal/contexts/screen-state-context';
import {
  OPPONENT_SORT_OPTIONS,
  pickHighlights,
  searchOpponents,
  sortOpponents,
  summarizeOpponents,
  type OpponentHighlights,
  type OpponentSort,
} from '@personal/utils/opponents';

import { OpponentRow } from './OpponentRow';

/** 相手別の成績の画面 */
export function OpponentsScreen() {
  const { records, matches } = useRecords();
  const [{ keyword, sort, visibleCount }, update] = useScreenState('opponents');

  const items = summarizeOpponents(matches, records.opponents);
  const shown = sortOpponents(searchOpponents(items, keyword), sort);

  return (
    <>
      <h1 className="sr-only">相手別の成績</h1>
      <FilterBar />
      {items.length === 0 ? (
        <NoMatches />
      ) : (
        <>
          <HighlightsCard highlights={pickHighlights(items)} />
          <SearchInput
            label="相手の名前で探す"
            placeholder={`相手（${PLAYER_SEARCH_PLACEHOLDER}）`}
            value={keyword}
            onChange={(value) => update({ keyword: value })}
          />
          <div className="flex items-center justify-between gap-3">
            <p role="status" className="text-sm text-gray-600">
              {shown.length}人
            </p>
            <select
              aria-label="並べ替え"
              value={sort}
              onChange={(e) => update({ sort: e.target.value as OpponentSort })}
              className="min-h-11 min-w-0 rounded-lg border border-gray-300 px-3"
            >
              {OPPONENT_SORT_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {shown.length === 0 ? (
            <EmptyMessage>条件に合う相手はいません。</EmptyMessage>
          ) : (
            <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-surface px-4">
              {shown.slice(0, visibleCount).map((item) => (
                <li key={item.opponent.id}>
                  <OpponentRow item={item} />
                </li>
              ))}
            </ul>
          )}
          {shown.length > visibleCount && (
            <ActionButton
              variant="secondary"
              className="w-full"
              onClick={() => update({ visibleCount: visibleCount + OPPONENTS_PER_PAGE })}
            >
              もっと見る（残り{shown.length - visibleCount}人）
            </ActionButton>
          )}
        </>
      )}
    </>
  );
}

function HighlightsCard({ highlights }: { highlights: OpponentHighlights }) {
  const rows = [
    { label: 'よく当たる相手', item: highlights.mostPlayed },
    { label: '得意な相手', item: highlights.strongest },
    { label: '苦手な相手', item: highlights.toughest },
  ].flatMap(({ label, item }) => (item ? [{ label, item }] : []));
  if (rows.length === 0) return null;
  return (
    <Card
      title="注目の相手"
      note={`得意・苦手は、勝敗が${MIN_MATCHES_FOR_AFFINITY}試合以上記録された相手から選んでいます。`}
    >
      <ul className="divide-y divide-gray-200">
        {rows.map(({ label, item }) => (
          <li key={label} className="pt-2 first:pt-0">
            <p className="text-xs text-gray-600">{label}</p>
            <OpponentRow item={item} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

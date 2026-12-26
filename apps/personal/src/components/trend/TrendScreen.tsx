'use client';

import { RANK_LABELS, type Rank } from '@/constants/rank';
import { formatMonth } from '@/utils/month';
import { ActionButton } from '@personal/components/ActionButton';
import { Card } from '@personal/components/Card';
import { FilterBar } from '@personal/components/FilterBar';
import { NoMatches } from '@personal/components/NoMatches';
import { SegmentedControl } from '@personal/components/SegmentedControl';
import { SummaryRows } from '@personal/components/SummaryRows';
import { TREND_MONTHS_PER_PAGE } from '@personal/constants/records';
import { useRecords } from '@personal/contexts/records-context';
import { useScreenState, type TrendTab } from '@personal/contexts/screen-state-context';
import { summarizeByMatchNo, summarizeByMyRank } from '@personal/utils/breakdown';
import { fiscalYearTrend, monthlyTrend } from '@personal/utils/trend';

import { PracticeCalendar } from './PracticeCalendar';

const TABS = [
  { value: 'month', label: '月・年度' },
  { value: 'calendar', label: 'カレンダー' },
  { value: 'detail', label: '級・試合順' },
] as const satisfies readonly { value: TrendTab; label: string }[];

/** 推移の画面 */
export function TrendScreen() {
  const [{ tab }, update] = useScreenState('trend');
  const { matches } = useRecords();
  return (
    <>
      <h1 className="sr-only">推移</h1>
      <SegmentedControl
        label="表示の切り替え"
        options={TABS}
        value={tab}
        onChange={(value) => update({ tab: value })}
      />
      {/* カレンダーは月を送って見るので，期間では絞り込まない */}
      <FilterBar showPeriod={tab !== 'calendar'} />
      {tab === 'calendar' ? (
        <PracticeCalendar />
      ) : matches.length === 0 ? (
        <NoMatches />
      ) : tab === 'month' ? (
        <MonthTab />
      ) : (
        <DetailTab />
      )}
    </>
  );
}

function MonthTab() {
  const { matches } = useRecords();
  const [{ visibleMonths }, update] = useScreenState('trend');
  const months = monthlyTrend(matches);
  const years = fiscalYearTrend(matches);
  return (
    <>
      <Card title="月ごと" note="棒の長さは対戦数、濃い緑は勝ちです。">
        <SummaryRows
          scaleByMatches
          rows={months.slice(0, visibleMonths).map(({ key, summary }) => ({
            key,
            label: formatMonth(key),
            summary,
          }))}
        />
        {months.length > visibleMonths && (
          <ActionButton
            variant="secondary"
            className="mt-3 w-full"
            onClick={() => update({ visibleMonths: visibleMonths + TREND_MONTHS_PER_PAGE })}
          >
            前の月も見る
          </ActionButton>
        )}
      </Card>
      <Card title="年度ごと" note="4月から翌年3月までを1年度としています。">
        <SummaryRows
          scaleByMatches
          rows={years.map(({ key, summary }) => ({ key, label: `${key}年度`, summary }))}
        />
      </Card>
    </>
  );
}

function DetailTab() {
  const { matches } = useRecords();
  return (
    <>
      <Card title="自分の級ごと" note="対戦した時点の自分の級で分けています。">
        <SummaryRows
          scaleByMatches
          rows={summarizeByMyRank(matches).map(({ key, summary }) => ({
            key,
            label: `${RANK_LABELS[key as Rank] ?? key}のとき`,
            summary,
          }))}
        />
      </Card>
      <Card title="その日の何試合目か" note="かるた会で付けた試合番号で分けています。">
        <SummaryRows
          scaleByMatches
          rows={summarizeByMatchNo(matches).map(({ key, summary }) => ({
            key,
            label: `第${key}試合`,
            summary,
          }))}
        />
      </Card>
    </>
  );
}

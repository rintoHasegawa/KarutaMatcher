'use client';

import { Button } from '@/components/ui/Button';
import { localToday } from '@/utils/local-date';
import { formatMonth, monthOfDate, monthOfRange, monthRange, shiftMonth, type DateRange } from '@/utils/month';

type MonthNavigatorProps = {
  /** 今の期間．選択中の月は別に持たず，ここから求める */
  range: DateRange;
  onRangeChange: (range: DateRange) => void;
};

const ALL_PERIOD: DateRange = { dateFrom: '', dateTo: '' };

/** 期間を月単位で選ぶ操作（前の月・次の月・今月・全期間） */
export function MonthNavigator({ range, onRangeChange }: MonthNavigatorProps) {
  const month = monthOfRange(range);

  const moveBy = (n: number) => {
    onRangeChange(monthRange(shiftMonth(month ?? monthOfDate(localToday()), n)));
  };

  return (
    <div role="group" aria-label="月ごとの表示" className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="secondary" onClick={() => moveBy(-1)}>
        前の月
      </Button>
      {/* 月を送っても「次の月」の位置が動かないよう，幅を固定する */}
      <span aria-live="polite" className="w-28 text-center text-sm font-medium text-gray-900">
        {month ? formatMonth(month) : '月の指定なし'}
      </span>
      <Button type="button" variant="secondary" onClick={() => moveBy(1)}>
        次の月
      </Button>
      <Button
        type="button"
        variant="secondary"
        onClick={() => onRangeChange(monthRange(monthOfDate(localToday())))}
      >
        今月
      </Button>
      <Button type="button" variant="secondary" onClick={() => onRangeChange(ALL_PERIOD)}>
        全期間
      </Button>
    </div>
  );
}

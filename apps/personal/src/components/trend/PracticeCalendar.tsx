'use client';

import { formatMonth, monthOfDate, shiftMonth } from '@/utils/month';
import { Card } from '@personal/components/Card';
import { MatchList } from '@personal/components/MatchList';
import { useRecords } from '@personal/contexts/records-context';
import { useScreenState } from '@personal/contexts/screen-state-context';
import { calendarCells } from '@personal/utils/calendar';
import { formatDate, formatWinLoss } from '@personal/utils/format';
import { groupByDay, type PracticeDay } from '@personal/utils/practice-days';
import { summarize } from '@personal/utils/summary';

const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

const NAV_BUTTON_CLASS = 'min-h-11 min-w-11 rounded-lg px-3 text-accent disabled:text-gray-300';

/** 練習した日のカレンダー（日を押すと，その日の対戦を下に出す） */
export function PracticeCalendar() {
  const { records, clubMatches, clubRests } = useRecords();
  const days = groupByDay(clubMatches, clubRests);
  const dayMap = new Map(days.map((day) => [day.date, day]));
  const currentMonth = monthOfDate(records.today);
  // 最後に練習した月から見せる（しばらく練習していなくても空のカレンダーから始めない）
  const [{ calendarMonth, calendarDate: selectedDate }, update] = useScreenState('trend');
  const month = calendarMonth ?? (days[0] ? monthOfDate(days[0].date) : currentMonth);

  const oldestMonth = days.length > 0 ? monthOfDate(days[days.length - 1].date) : currentMonth;
  const newestMonth =
    days.length > 0 && monthOfDate(days[0].date) > currentMonth
      ? monthOfDate(days[0].date)
      : currentMonth;
  const monthDays = days.filter((day) => monthOfDate(day.date) === month);
  const selectedDay = selectedDate ? dayMap.get(selectedDate) : undefined;

  function moveMonth(months: number) {
    update({ calendarMonth: shiftMonth(month, months), calendarDate: null });
  }

  return (
    <>
      <section className="rounded-xl border border-gray-200 bg-surface p-3">
        <div className="flex items-center justify-between">
          <button
            type="button"
            aria-label="前の月"
            disabled={month <= oldestMonth}
            onClick={() => moveMonth(-1)}
            className={NAV_BUTTON_CLASS}
          >
            ◀
          </button>
          <h2 aria-live="polite" className="text-center font-bold">
            {formatMonth(month)}
            <span className="block text-xs font-normal text-gray-600">
              練習 {monthDays.length}日・
              {summarize(monthDays.flatMap((day) => day.matches)).matches}
              試合
            </span>
          </h2>
          <button
            type="button"
            aria-label="次の月"
            disabled={month >= newestMonth}
            onClick={() => moveMonth(1)}
            className={NAV_BUTTON_CLASS}
          >
            ▶
          </button>
        </div>
        <div className="mt-2 grid grid-cols-7 gap-1 text-center text-xs text-gray-500">
          {WEEKDAY_LABELS.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {calendarCells(month).map((date, index) =>
            date ? (
              <CalendarDay
                key={date}
                date={date}
                day={dayMap.get(date)}
                isToday={date === records.today}
                selected={date === selectedDate}
                onSelect={() => update({ calendarMonth: month, calendarDate: date })}
              />
            ) : (
              <span key={index} />
            ),
          )}
        </div>
        <p className="mt-3 text-xs leading-5 text-gray-500">
          色の付いた日が練習した日で、数字は対戦数です。日を押すと、その日の対戦が下に出ます。
        </p>
      </section>
      {selectedDay && selectedDate && (
        <Card
          title={formatDate(selectedDate)}
          note={
            selectedDay.matches.length > 0
              ? formatWinLoss(summarize(selectedDay.matches))
              : '休みのみ'
          }
        >
          <MatchList matches={selectedDay.matches} rests={selectedDay.rests} />
        </Card>
      )}
    </>
  );
}

function CalendarDay({
  date,
  day,
  isToday,
  selected,
  onSelect,
}: {
  date: string;
  day: PracticeDay | undefined;
  isToday: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const dayNo = Number(date.slice(-2));
  const baseClass = `flex min-h-12 flex-col items-center justify-center rounded-lg text-sm tabular-nums ${
    isToday ? 'ring-1 ring-gray-400' : ''
  }`;
  if (!day) return <span className={`${baseClass} text-gray-500`}>{dayNo}</span>;
  const detail = day.matches.length > 0 ? `${day.matches.length}試合` : '休みのみ';
  return (
    <button
      type="button"
      aria-label={`${formatDate(date)} ${detail}`}
      aria-pressed={selected}
      onClick={onSelect}
      className={`${baseClass} ${selected ? 'bg-accent-solid text-white' : 'bg-gray-200 text-gray-900'}`}
    >
      <span className="font-bold">{dayNo}</span>
      <span className="text-xs">{day.matches.length > 0 ? day.matches.length : '休'}</span>
    </button>
  );
}

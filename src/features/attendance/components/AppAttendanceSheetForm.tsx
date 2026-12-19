'use client';

import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/Button';
import {
  ATTENDANCE_MAX_CHOICES,
  ATTENDANCE_MESSAGES,
  ATTENDANCE_TIME_LABEL_MAX_LENGTH,
  ATTENDANCE_TITLE_MAX_LENGTH,
} from '@/constants/attendance';
import { formatAttendanceChoiceLabel, isValidDateKey, type AppChoiceInput } from '@/utils/attendance-choice';
import { localToday } from '@/utils/local-date';

/** 編集中の候補 1 行（key は画面上の行の識別．保存済みの候補は id を持つ） */
type ChoiceRow = { key: string; id: string | null; date: string; timeLabel: string };

/** 作成・編集の初期値 */
export type AppAttendanceSheetFormValue = { title: string; choices: AppChoiceInput[] };

type AppAttendanceSheetFormProps = {
  /** 編集する出欠表（作成なら省く） */
  initial?: AppAttendanceSheetFormValue;
  submitLabel: string;
  submitting: boolean;
  onSubmit: (value: AppAttendanceSheetFormValue) => void;
  onCancel?: () => void;
};

/** YYYY-MM の月の最初の日 */
function firstDayOfMonth(month: string): string {
  return `${month}-01`;
}

/** 日付（YYYY-MM-DD）の翌日 */
function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** 「2027年1月」の形の出欠表の名前 */
function monthTitle(month: string): string {
  const [y, m] = month.split('-');
  return `${Number(y)}年${Number(m)}月の練習`;
}

let rowSeq = 0;
function newRowKey(): string {
  rowSeq += 1;
  return `row-${rowSeq}`;
}

/**
 * アプリの出欠表の作成・編集フォーム（月を選ぶ → 候補の日付と時間帯を足す）．
 * 候補を消すと，その候補への回答も消える（保存時）
 */
export function AppAttendanceSheetForm({ initial, submitLabel, submitting, onSubmit, onCancel }: AppAttendanceSheetFormProps) {
  const [month, setMonth] = useState(() => (initial?.choices[0]?.date ?? localToday()).slice(0, 7));
  const [title, setTitle] = useState(initial?.title ?? monthTitle((initial?.choices[0]?.date ?? localToday()).slice(0, 7)));
  // 名前を手で変えるまでは，月を変えたら名前も追従させる
  const [titleTouched, setTitleTouched] = useState(initial !== undefined);
  const [rows, setRows] = useState<ChoiceRow[]>(
    () => initial?.choices.map((c) => ({ key: newRowKey(), id: c.id, date: c.date, timeLabel: c.timeLabel ?? '' })) ?? [],
  );
  const [error, setError] = useState<string | null>(null);

  const changeMonth = (value: string) => {
    setMonth(value);
    if (!titleTouched && value) setTitle(monthTitle(value));
  };

  const addRow = () => {
    const last = rows[rows.length - 1];
    // 続けて足すときは，前の行の翌日・同じ時間帯を入れておく（毎週同じ時間帯の練習を足しやすくする）
    const date = last && isValidDateKey(last.date) ? nextDay(last.date) : month ? firstDayOfMonth(month) : localToday();
    setRows((prev) => [...prev, { key: newRowKey(), id: null, date, timeLabel: last?.timeLabel ?? '' }]);
  };

  const updateRow = (key: string, patch: Partial<ChoiceRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const removeRow = (key: string) => setRows((prev) => prev.filter((r) => r.key !== key));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (title.trim() === '') return setError(ATTENDANCE_MESSAGES.titleRequired);
    if (rows.length === 0) return setError(ATTENDANCE_MESSAGES.choicesRequired);
    if (rows.some((r) => !isValidDateKey(r.date))) return setError(ATTENDANCE_MESSAGES.invalidChoice);
    const slots = new Set(rows.map((r) => `${r.date} ${r.timeLabel.trim()}`));
    if (slots.size !== rows.length) return setError(ATTENDANCE_MESSAGES.duplicateChoice);
    setError(null);
    onSubmit({
      title: title.trim(),
      choices: rows.map((r) => ({ id: r.id, date: r.date, timeLabel: r.timeLabel.trim() === '' ? null : r.timeLabel.trim() })),
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex flex-wrap gap-4">
        <div>
          <label htmlFor="app-sheet-month" className="block text-sm font-medium text-gray-700">
            月
          </label>
          <input
            id="app-sheet-month"
            type="month"
            value={month}
            onChange={(e) => changeMonth(e.target.value)}
            className="mt-1 rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="min-w-0 flex-1">
          <label htmlFor="app-sheet-title" className="block text-sm font-medium text-gray-700">
            出欠表の名前
          </label>
          <input
            id="app-sheet-title"
            type="text"
            value={title}
            maxLength={ATTENDANCE_TITLE_MAX_LENGTH}
            onChange={(e) => {
              setTitle(e.target.value);
              setTitleTouched(true);
            }}
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-gray-700">候補（練習の日付と時間帯）</legend>
        {rows.length === 0 ? (
          <p className="text-sm text-gray-500">「候補を追加」で練習の日付を足してください。</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((row, i) => (
              <li key={row.key} className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  aria-label={`候補 ${i + 1} の日付`}
                  value={row.date}
                  min={month ? firstDayOfMonth(month) : undefined}
                  onChange={(e) => updateRow(row.key, { date: e.target.value })}
                  className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                />
                <input
                  type="text"
                  aria-label={`候補 ${i + 1} の時間帯`}
                  placeholder="時間帯（任意．例: 18:00-21:00）"
                  value={row.timeLabel}
                  maxLength={ATTENDANCE_TIME_LABEL_MAX_LENGTH}
                  onChange={(e) => updateRow(row.key, { timeLabel: e.target.value })}
                  className="min-w-0 flex-1 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                />
                <span className="text-xs text-gray-500">
                  {isValidDateKey(row.date) && formatAttendanceChoiceLabel(row.date, row.timeLabel.trim() || null)}
                </span>
                <Button type="button" variant="ghost" onClick={() => removeRow(row.key)} aria-label={`候補 ${i + 1} を削除`}>
                  削除
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Button
          type="button"
          variant="secondary"
          onClick={addRow}
          disabled={rows.length >= ATTENDANCE_MAX_CHOICES}
          className="mt-2"
        >
          候補を追加
        </Button>
        {initial && (
          <p className="mt-2 text-xs text-gray-500">候補を削除すると、その候補への回答も消えます。</p>
        )}
      </fieldset>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={submitting}>
          {submitting ? '保存中...' : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
            キャンセル
          </Button>
        )}
      </div>
    </form>
  );
}

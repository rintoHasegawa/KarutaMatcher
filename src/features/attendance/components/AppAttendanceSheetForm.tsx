'use client';

import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/Button';
import { ErrorAlert } from '@/components/ui/ErrorAlert';
import {
  ATTENDANCE_MAX_CHOICES,
  ATTENDANCE_MESSAGES,
  ATTENDANCE_TIME_LABEL_MAX_LENGTH,
  ATTENDANCE_TITLE_MAX_LENGTH,
} from '@/constants/attendance';
import {
  formatAttendanceChoiceLabel,
  isValidDateKey,
  type AppChoiceInput,
  type AppSheetSnapshot,
} from '@/utils/attendance-choice';
import { localToday } from '@/utils/local-date';

import {
  describeAppSheetChanges,
  mergeAppSheetDraft,
  toDraftRow,
  type AppSheetDraft,
  type AppSheetDraftRow,
} from '../utils/app-sheet-merge';

/** 作成・編集の入力 */
export type AppAttendanceSheetFormValue = { title: string; choices: AppChoiceInput[] };

type AppAttendanceSheetFormProps = {
  /** 編集する出欠表（作成なら省く） */
  initial?: AppSheetSnapshot;
  submitLabel: string;
  submitting: boolean;
  /**
   * 送信する．編集では expected に，編集を始めたときの内容を渡す．
   * ほかの人が先に変えていて保存できなかったときは，今の内容を返すとフォームに取り込む
   */
  onSubmit: (
    value: AppAttendanceSheetFormValue,
    expected?: AppSheetSnapshot,
  ) => void | Promise<AppSheetSnapshot | null | void>;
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
  // base は編集を始めたとき（または取り込んだとき）の内容．initial はほかの人の変更で新しくなることがあり，
  // 保存時にそれと比べると行に出ていない候補を見落とすため，フォームを開いたときの値を行と一緒に持つ
  const [form, setForm] = useState<{ draft: AppSheetDraft; base?: AppSheetSnapshot; notice: string | null }>(() => ({
    draft: {
      title: initial?.title ?? monthTitle(localToday().slice(0, 7)),
      rows: initial?.choices.map(toDraftRow) ?? [],
    },
    base: initial,
    notice: null,
  }));
  const { title, rows } = form.draft;
  // 名前を手で変えるまでは，月を変えたら名前も追従させる
  const [titleTouched, setTitleTouched] = useState(initial !== undefined);
  const [error, setError] = useState<string | null>(null);

  const setTitle = (value: string) => setForm((prev) => ({ ...prev, draft: { ...prev.draft, title: value } }));
  const setRows = (update: (rows: AppSheetDraftRow[]) => AppSheetDraftRow[]) =>
    setForm((prev) => ({ ...prev, draft: { ...prev.draft, rows: update(prev.draft.rows) } }));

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

  const updateRow = (key: string, patch: Partial<AppSheetDraftRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const removeRow = (key: string) => setRows((prev) => prev.filter((r) => r.key !== key));

  /** ほかの人が先に保存していた今の内容を取り込む（送信中に変えた入力も残すため，その時点の入力に取り込む） */
  const takeLatest = (latest: AppSheetSnapshot) => {
    setForm((prev) => {
      if (!prev.base) return prev;
      const { draft, changes } = mergeAppSheetDraft(prev.base, prev.draft, latest);
      return { draft, base: latest, notice: describeAppSheetChanges(changes) };
    });
    // 日付の欄は選んでいる月より前の日を受け付けないため，前の月の候補が加わっても保存できるように月を合わせる
    const firstMonth = latest.choices.map((c) => c.date.slice(0, 7)).sort()[0];
    if (firstMonth) setMonth((prev) => (firstMonth < prev ? firstMonth : prev));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (title.trim() === '') return setError(ATTENDANCE_MESSAGES.titleRequired);
    if (rows.length === 0) return setError(ATTENDANCE_MESSAGES.choicesRequired);
    if (rows.some((r) => !isValidDateKey(r.date))) return setError(ATTENDANCE_MESSAGES.invalidChoice);
    const slots = new Set(rows.map((r) => `${r.date} ${r.timeLabel.trim()}`));
    if (slots.size !== rows.length) return setError(ATTENDANCE_MESSAGES.duplicateChoice);
    setError(null);
    setForm((prev) => ({ ...prev, notice: null }));
    const value = {
      title: title.trim(),
      choices: rows.map((r) => ({ id: r.id, date: r.date, timeLabel: r.timeLabel.trim() === '' ? null : r.timeLabel.trim() })),
    };
    const latest = await (form.base ? onSubmit(value, form.base) : onSubmit(value));
    if (latest) takeLatest(latest);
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

      {form.notice && <ErrorAlert>{form.notice}</ErrorAlert>}
      {error && (
        <p role="alert" className="text-sm text-red-700">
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

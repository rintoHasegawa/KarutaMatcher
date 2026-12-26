'use client';

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/Button';
import {
  ATTENDANCE_ANSWER,
  ATTENDANCE_ANSWER_MARKS,
  ATTENDANCE_COMMENT_MAX_LENGTH,
  ATTENDANCE_MESSAGES,
  ATTENDANCE_NAME_MAX_LENGTH,
  type AttendanceAnswer,
} from '@/constants/attendance';
import type { AnswerInput } from '@/utils/attendance-choice';
import { normalizeAttendanceName } from '@/utils/attendance-name';

/** 名前の入力欄に出す候補の最大件数 */
const MAX_NAME_SUGGESTIONS = 8;

/** 選べる回答（未回答は「選び直して外す」で表す） */
const ANSWER_CHOICES: AttendanceAnswer[] = [ATTENDANCE_ANSWER.YES, ATTENDANCE_ANSWER.MAYBE, ATTENDANCE_ANSWER.NO];

const SELECTED_CLASSES: Record<AttendanceAnswer, string> = {
  [ATTENDANCE_ANSWER.NONE]: '',
  [ATTENDANCE_ANSWER.YES]: 'border-green-600 bg-green-50 text-green-700',
  [ATTENDANCE_ANSWER.MAYBE]: 'border-amber-500 bg-amber-50 text-amber-700',
  [ATTENDANCE_ANSWER.NO]: 'border-gray-500 bg-gray-100 text-gray-900',
};

const ANSWER_NAMES: Record<AttendanceAnswer, string> = {
  [ATTENDANCE_ANSWER.NONE]: '未回答',
  [ATTENDANCE_ANSWER.YES]: '参加',
  [ATTENDANCE_ANSWER.MAYBE]: '未定',
  [ATTENDANCE_ANSWER.NO]: '不参加',
};

type AttendanceAnswerFormProps = {
  /** 候補（表示の順） */
  choices: { id: string; label: string }[];
  /** 名前の選択肢（選手の名前）．無ければ名前は自由入力だけ */
  playerNames: string[];
  /** 最初に入れておく回答（既存の回答を直すとき） */
  initial?: AnswerInput;
  submitLabel: string;
  submitting: boolean;
  onSubmit: (input: AnswerInput) => void;
  onCancel?: () => void;
};

/**
 * 出欠の回答フォーム（名前・候補ごとの ○△×・コメント）．
 * 名前は入力すると選手の一覧から候補が出る．一覧にない人（新しい人・見学者）はそのまま入力して回答できる
 */
export function AttendanceAnswerForm({
  choices,
  playerNames,
  initial,
  submitLabel,
  submitting,
  onSubmit,
  onCancel,
}: AttendanceAnswerFormProps) {
  const [nameInput, setNameInput] = useState(initial?.name ?? '');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const suggestionListId = useId();
  // 候補を閉じる遅延タイマー．アンマウント後に発火して state を更新しないよう，アンマウント時に止める
  const hideSuggestionsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (hideSuggestionsTimer.current !== null) clearTimeout(hideSuggestionsTimer.current);
    },
    [],
  );
  const [answers, setAnswers] = useState<Record<string, AttendanceAnswer>>(initial?.answers ?? {});
  const [comment, setComment] = useState(initial?.comment ?? '');
  const [error, setError] = useState<string | null>(null);

  const name = nameInput.trim();
  const nameKey = normalizeAttendanceName(name);
  // 入力した文字を含む選手名を候補に出す（ひらがな・カタカナ・全角半角・空白の違いは無視する）
  const suggestions = useMemo(() => {
    if (nameKey === '') return [];
    return playerNames
      .filter((n) => normalizeAttendanceName(n).includes(nameKey) && normalizeAttendanceName(n) !== nameKey)
      .slice(0, MAX_NAME_SUGGESTIONS);
  }, [playerNames, nameKey]);
  const isListedName = nameKey !== '' && playerNames.some((n) => normalizeAttendanceName(n) === nameKey);

  const pickSuggestion = (n: string) => {
    setNameInput(n);
    setShowSuggestions(false);
  };

  const toggle = (choiceId: string, answer: AttendanceAnswer) =>
    setAnswers((prev) => ({ ...prev, [choiceId]: prev[choiceId] === answer ? ATTENDANCE_ANSWER.NONE : answer }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (name === '') {
      setError(ATTENDANCE_MESSAGES.nameRequired);
      return;
    }
    setError(null);
    const current = new Set(choices.map((c) => c.id));
    onSubmit({
      name,
      comment: comment.trim() === '' ? null : comment.trim(),
      // 画面に無い候補（直す前の回答に残っていた候補）は送らない
      answers: Object.fromEntries(Object.entries(answers).filter(([id]) => current.has(id))),
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-2">
        <label htmlFor="attendance-answer-name" className="block text-sm font-medium text-gray-700">
          名前
        </label>
        <div className="relative">
          <input
            id="attendance-answer-name"
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showSuggestions && suggestions.length > 0}
            aria-controls={suggestionListId}
            autoComplete="off"
            value={nameInput}
            maxLength={ATTENDANCE_NAME_MAX_LENGTH}
            placeholder="名前を入力（例: 山田太郎）"
            onChange={(e) => {
              setNameInput(e.target.value);
              setShowSuggestions(true);
            }}
            onFocus={() => setShowSuggestions(true)}
            // 候補を押す前に閉じないよう，閉じるのを少し遅らせる
            onBlur={() => {
              if (hideSuggestionsTimer.current !== null) clearTimeout(hideSuggestionsTimer.current);
              hideSuggestionsTimer.current = setTimeout(() => {
                hideSuggestionsTimer.current = null;
                setShowSuggestions(false);
              }, 150);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setShowSuggestions(false);
            }}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
          {showSuggestions && suggestions.length > 0 && (
            <ul
              id={suggestionListId}
              role="listbox"
              aria-label="名前の候補"
              className="absolute z-10 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-gray-200 bg-white shadow-lg"
            >
              {suggestions.map((n) => (
                <li key={n} role="option" aria-selected={false}>
                  <button
                    type="button"
                    // フォーカスを入力欄に残したまま選べるようにする
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pickSuggestion(n)}
                    className="block w-full px-3 py-2 text-left text-sm text-gray-800 hover:bg-gray-100"
                  >
                    {n}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {name !== '' && playerNames.length > 0 && !isListedName && (
          <p className="text-xs text-amber-700">選手の一覧にない名前です。このまま回答できます。</p>
        )}
        <p className="text-xs text-gray-500">
          {playerNames.length > 0 && '名前を入力すると、選手の一覧から候補が出ます。'}
          {initial
            ? '名前を変えると、この回答の名前が変わります。'
            : '同じ名前で回答し直すと、前の回答を上書きします。'}
        </p>
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-gray-700">出欠（○ 参加・△ 未定・× 不参加）</legend>
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
          {choices.map((choice) => (
            <li key={choice.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="text-sm text-gray-800">{choice.label}</span>
              <div className="flex gap-1" role="group" aria-label={choice.label}>
                {ANSWER_CHOICES.map((answer) => {
                  const selected = answers[choice.id] === answer;
                  return (
                    <button
                      key={answer}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`${choice.label} ${ANSWER_NAMES[answer]}`}
                      onClick={() => toggle(choice.id, answer)}
                      className={`h-9 w-10 rounded-md border text-base font-bold ${
                        selected ? SELECTED_CLASSES[answer] : 'border-gray-300 bg-white text-gray-500 hover:bg-gray-50'
                      }`}
                    >
                      {ATTENDANCE_ANSWER_MARKS[answer]}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      </fieldset>

      <div>
        <label htmlFor="attendance-answer-comment" className="block text-sm font-medium text-gray-700">
          コメント（任意）
        </label>
        <textarea
          id="attendance-answer-comment"
          value={comment}
          maxLength={ATTENDANCE_COMMENT_MAX_LENGTH}
          rows={2}
          onChange={(e) => setComment(e.target.value)}
          className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={submitting}>
          {submitting ? '送信中...' : submitLabel}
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

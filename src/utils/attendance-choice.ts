import {
  ATTENDANCE_ANSWER,
  ATTENDANCE_CHOICE_LABEL_MAX_LENGTH,
  ATTENDANCE_COMMENT_MAX_LENGTH,
  ATTENDANCE_MAX_CHOICES,
  ATTENDANCE_MESSAGES,
  ATTENDANCE_NAME_MAX_LENGTH,
  ATTENDANCE_TIME_LABEL_MAX_LENGTH,
  ATTENDANCE_TITLE_MAX_LENGTH,
  type AttendanceAnswer,
} from '@/constants/attendance';
import { isUuid } from '@/utils/uuid';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
/** YYYY-MM-DD の形（PostgreSQL に無い 0 年は除く） */
const DATE_PATTERN = /^(?!0000)\d{4}-\d{2}-\d{2}$/;

/** 日付（YYYY-MM-DD）が実在する日かを確かめる（2027-02-30 等を受け付けない） */
export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * アプリの出欠表の候補の表示名を作る（調整さんの候補と同じ「12/2(水) 18:00-19:30」の形）．
 * 候補の label 列に保存し，出欠表の画面・対戦決定の時間帯の欄でそのまま使う
 * @param date - 候補の日付（YYYY-MM-DD）
 * @param timeLabel - 時間帯（無ければ null）
 */
export function formatAttendanceChoiceLabel(date: string, timeLabel: string | null): string {
  const d = new Date(`${date}T00:00:00Z`);
  const day = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEKDAYS[d.getUTCDay()]})`;
  return timeLabel ? `${day} ${timeLabel}` : day;
}

/** 並べ替えられる候補（日付・時間帯・並び順を持つもの） */
type SortableChoice = { date: string | null; timeLabel: string | null; position: number };

/**
 * アプリの出欠表の候補を表示の順（日付 → 時間帯 → 足した順）に並べる．
 * アプリの出欠表は position（回答の配列の添字）を並べ替えないため，表示の順はここで決める
 */
export function sortAppAttendanceChoices<T extends SortableChoice>(choices: T[]): T[] {
  return [...choices].sort(
    (a, b) =>
      (a.date ?? '').localeCompare(b.date ?? '') ||
      (a.timeLabel ?? '').localeCompare(b.timeLabel ?? '') ||
      a.position - b.position,
  );
}

/** アプリの出欠表の候補の入力（作成・編集） */
export type AppChoiceInput = {
  /** 既存の候補 ID（新しい候補は null） */
  id: string | null;
  date: string;
  timeLabel: string | null;
};

/** 入力の検証結果 */
export type ParseResult<T> = { ok: true; value: T } | { ok: false; message: string };

/**
 * アプリの出欠表の作成・編集の入力（{ title, choices: [{ id?, date, timeLabel? }] }）を検証する．
 * 時間帯は前後の空白を除き，空なら null にする．同じ日付・時間帯の候補が重なれば入力エラーにする
 */
export function parseAppSheetInput(body: unknown): ParseResult<{ title: string; choices: AppChoiceInput[] }> {
  if (typeof body !== 'object' || body === null) return { ok: false, message: ATTENDANCE_MESSAGES.invalidChoice };
  const { title: rawTitle, choices: rawChoices } = body as { title?: unknown; choices?: unknown };

  const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (title === '') return { ok: false, message: ATTENDANCE_MESSAGES.titleRequired };
  if (title.length > ATTENDANCE_TITLE_MAX_LENGTH) return { ok: false, message: ATTENDANCE_MESSAGES.titleTooLong };

  if (!Array.isArray(rawChoices) || rawChoices.length === 0) {
    return { ok: false, message: ATTENDANCE_MESSAGES.choicesRequired };
  }
  if (rawChoices.length > ATTENDANCE_MAX_CHOICES) return { ok: false, message: ATTENDANCE_MESSAGES.tooManyChoices };

  const choices: AppChoiceInput[] = [];
  const seenIds = new Set<string>();
  const seenSlots = new Set<string>();
  for (const raw of rawChoices) {
    if (typeof raw !== 'object' || raw === null) return { ok: false, message: ATTENDANCE_MESSAGES.invalidChoice };
    const { id, date, timeLabel } = raw as { id?: unknown; date?: unknown; timeLabel?: unknown };
    if (id !== undefined && id !== null && !isUuid(id)) return { ok: false, message: ATTENDANCE_MESSAGES.invalidChoice };
    if (!isValidDateKey(date)) return { ok: false, message: ATTENDANCE_MESSAGES.invalidChoice };
    if (timeLabel !== undefined && timeLabel !== null && typeof timeLabel !== 'string') {
      return { ok: false, message: ATTENDANCE_MESSAGES.invalidChoice };
    }
    const time = typeof timeLabel === 'string' ? timeLabel.trim() : '';
    if (time.length > ATTENDANCE_TIME_LABEL_MAX_LENGTH) return { ok: false, message: ATTENDANCE_MESSAGES.invalidChoice };
    if (formatAttendanceChoiceLabel(date, time).length > ATTENDANCE_CHOICE_LABEL_MAX_LENGTH) {
      return { ok: false, message: ATTENDANCE_MESSAGES.invalidChoice };
    }
    const choiceId = typeof id === 'string' ? id.toLowerCase() : null;
    if (choiceId) {
      if (seenIds.has(choiceId)) return { ok: false, message: ATTENDANCE_MESSAGES.invalidChoice };
      seenIds.add(choiceId);
    }
    const slot = `${date} ${time}`;
    if (seenSlots.has(slot)) return { ok: false, message: ATTENDANCE_MESSAGES.duplicateChoice };
    seenSlots.add(slot);
    choices.push({ id: choiceId, date, timeLabel: time === '' ? null : time });
  }
  return { ok: true, value: { title, choices } };
}

/** アプリの出欠表の名前・候補（編集を始めたときの内容．保存時に，ほかの人が先に変えていないかを比べる） */
export type AppSheetSnapshot = {
  title: string;
  choices: { id: string; date: string; timeLabel: string | null }[];
};

/**
 * 編集を始めたときの内容（PATCH のボディの expected．{ title, choices: [{ id, date, timeLabel }] }）を検証する．
 * 保存済みの値と比べるだけなので，名前・時間帯は整えずにそのまま返す
 * @returns 形が不正なら null
 */
export function parseExpectedAppSheet(value: unknown): AppSheetSnapshot | null {
  if (typeof value !== 'object' || value === null) return null;
  const { title, choices: rawChoices } = value as { title?: unknown; choices?: unknown };
  if (typeof title !== 'string') return null;
  if (!Array.isArray(rawChoices) || rawChoices.length > ATTENDANCE_MAX_CHOICES) return null;

  const choices: AppSheetSnapshot['choices'] = [];
  for (const raw of rawChoices) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { id, date, timeLabel } = raw as { id?: unknown; date?: unknown; timeLabel?: unknown };
    if (!isUuid(id) || !isValidDateKey(date)) return null;
    if (timeLabel !== null && typeof timeLabel !== 'string') return null;
    choices.push({ id, date, timeLabel });
  }
  return { title, choices };
}

/** 回答の入力（回答用 URL からの回答・master の修正） */
export type AnswerInput = {
  name: string;
  comment: string | null;
  /** 候補 ID → 回答 */
  answers: Record<string, AttendanceAnswer>;
};

const ANSWER_VALUES = new Set<number>(Object.values(ATTENDANCE_ANSWER));

/** DB に保存できない文字（NUL と，対になっていないサロゲート）．u フラグにより，絵文字等の正しい対には当たらない */
const UNSTORABLE_CHARS = /[\u0000\p{Surrogate}]/u;

/**
 * 回答の入力（{ name, comment?, answers: { <候補 ID>: 0〜3 } }）を検証する．
 * 名前・コメントは前後の空白を除く（コメントが空なら null）．
 * 候補 ID が出欠表の候補かは保存時（DB 関数）に確かめる
 */
export function parseAnswerInput(body: unknown): ParseResult<AnswerInput> {
  if (typeof body !== 'object' || body === null) return { ok: false, message: ATTENDANCE_MESSAGES.invalidAnswers };
  const { name: rawName, comment: rawComment, answers: rawAnswers } = body as {
    name?: unknown;
    comment?: unknown;
    answers?: unknown;
  };

  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (name === '') return { ok: false, message: ATTENDANCE_MESSAGES.nameRequired };
  if (name.length > ATTENDANCE_NAME_MAX_LENGTH) return { ok: false, message: ATTENDANCE_MESSAGES.nameTooLong };

  if (rawComment !== undefined && rawComment !== null && typeof rawComment !== 'string') {
    return { ok: false, message: ATTENDANCE_MESSAGES.invalidAnswers };
  }
  const comment = typeof rawComment === 'string' ? rawComment.trim() : '';
  if (comment.length > ATTENDANCE_COMMENT_MAX_LENGTH) return { ok: false, message: ATTENDANCE_MESSAGES.commentTooLong };
  if (UNSTORABLE_CHARS.test(name) || UNSTORABLE_CHARS.test(comment)) {
    return { ok: false, message: ATTENDANCE_MESSAGES.invalidAnswers };
  }

  if (typeof rawAnswers !== 'object' || rawAnswers === null || Array.isArray(rawAnswers)) {
    return { ok: false, message: ATTENDANCE_MESSAGES.invalidAnswers };
  }
  const entries = Object.entries(rawAnswers);
  if (entries.length > ATTENDANCE_MAX_CHOICES) return { ok: false, message: ATTENDANCE_MESSAGES.invalidAnswers };
  const answers: Record<string, AttendanceAnswer> = {};
  for (const [choiceId, value] of entries) {
    if (!isUuid(choiceId) || typeof value !== 'number' || !ANSWER_VALUES.has(value)) {
      return { ok: false, message: ATTENDANCE_MESSAGES.invalidAnswers };
    }
    answers[choiceId.toLowerCase()] = value as AttendanceAnswer;
  }
  return { ok: true, value: { name, comment: comment === '' ? null : comment, answers } };
}

/**
 * 回答（候補の position ごとの配列）を，候補 ID → 回答の形にする（回答フォームに入れるため）．
 * 未回答の候補は含めない
 * @param choices - 出欠表の候補
 * @param answers - 回答者の回答（position が添字）
 */
export function answersByChoiceId(
  choices: { id: string; position: number }[],
  answers: AttendanceAnswer[],
): Record<string, AttendanceAnswer> {
  const result: Record<string, AttendanceAnswer> = {};
  for (const c of choices) {
    const answer = answers[c.position] ?? ATTENDANCE_ANSWER.NONE;
    if (answer !== ATTENDANCE_ANSWER.NONE) result[c.id] = answer;
  }
  return result;
}

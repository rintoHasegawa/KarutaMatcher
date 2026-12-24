/**
 * 調整さんの出欠表ページ（HTML）を読み取る純粋関数
 *
 * 調整さんには公開の API・CSV 出力が無いため，ページの HTML に埋め込まれた
 * `window.Chouseisan = { "event": {...}, "choices" : [...], ... };` を読む．
 * 公開仕様ではないため，想定と違う形なら ChouseisanParseError を投げる（推測で読み進めない）．
 *
 * 2026-12-17 時点の形:
 *   - event: { id, name, detail, upd_datetime, members: [{ id, num, name, comment, kouho: number[], attend }] }
 *   - choices: [{ num, choice: "12/2(水) 18:00-19:30", fixed }]（event.choices にも同じものがある）
 *   - kouho は choices と同じ順の回答（1 = ○，2 = △，3 = ×，0 = 未回答）
 *   - オブジェクトの末尾にカンマがある（JSON としては不正）．キーと値の区切りの空白も一定でない
 */

import {
  ATTENDANCE_ANSWER,
  ATTENDANCE_CHOICE_LABEL_MAX_LENGTH,
  ATTENDANCE_COMMENT_MAX_LENGTH,
  ATTENDANCE_MAX_CHOICES,
  ATTENDANCE_MAX_RESPONDENTS,
  ATTENDANCE_NAME_MAX_LENGTH,
  ATTENDANCE_TIME_LABEL_MAX_LENGTH,
  ATTENDANCE_TITLE_MAX_LENGTH,
  type AttendanceAnswer,
} from '@/constants/attendance';
import { truncateText } from '@/utils/truncate-text';

/** 調整さんのページを読み取れなかった（ページの形が想定と違う） */
export class ChouseisanParseError extends Error {
  constructor(detail: string) {
    super(`chouseisan parse failed: ${detail}`);
    this.name = 'ChouseisanParseError';
  }
}

/** 読み取った候補（日付・時間帯） */
export type ChouseisanChoice = {
  /** 調整さんでの並び順（0 始まり．回答の answers の添字） */
  position: number;
  /** 候補の文字列そのまま */
  label: string;
  /** 日付（YYYY-MM-DD）．読み取れなければ null（日付不明） */
  date: string | null;
  /** 時間帯（例: 「18:00-19:30」）．無ければ null */
  timeLabel: string | null;
};

/** 読み取った回答者 1 人分 */
export type ChouseisanRespondent = {
  /** 調整さんの回答者 ID */
  sourceMemberId: string;
  /** 調整さんでの並び順（0 始まり） */
  position: number;
  name: string;
  comment: string | null;
  /** 候補の並び順ごとの回答 */
  answers: AttendanceAnswer[];
};

/** 読み取った出欠表 */
export type ChouseisanSheet = {
  /** イベント名 */
  title: string;
  /** 調整さん側の最終更新日時（ISO 8601）．無ければ null */
  updatedAt: string | null;
  choices: ChouseisanChoice[];
  respondents: ChouseisanRespondent[];
};

const ASSIGNMENT_MARKER = 'window.Chouseisan';

const WEEKDAY_CHARS = ['日', '月', '火', '水', '木', '金', '土'];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 候補の文字列の先頭の日付（例: 「12/2(水) 18:00-19:30」「2027/1/6（水）」「12月2日 夜」）．
 * 全角は NFKC で半角にしてから当てる
 */
const CHOICE_DATE_PATTERN =
  /^\s*(?:(\d{4})\s*[/年.-]\s*)?(\d{1,2})\s*[/月.-]\s*(\d{1,2})\s*日?\s*(?:[(（]\s*([日月火水木金土])(?:曜日?)?\s*[)）])?\s*([\s\S]*)$/;

/** イベント名の年（例: 「2026年12月」．「2026年度」は含めない） */
const TITLE_YEAR_PATTERN = /(\d{4})\s*年(?!\s*度)/;
/** イベント名の年度（例: 「2026年度 1月練習」．4 月始まり） */
const TITLE_FISCAL_YEAR_PATTERN = /(\d{4})\s*年\s*度/;
/** イベント名の月（例: 「12月練習日程」） */
const TITLE_MONTH_PATTERN = /(\d{1,2})\s*月/;
/** イベント名の月の範囲（例: 「4月〜3月」「4~3月」「4月1日から翌年3月31日」） */
const TITLE_MONTH_RANGE_PATTERN =
  /(?<!\d)(\d{1,2})\s*(?:月\s*(?:\d{1,2}\s*日\s*)?)?(?:[〜~\-‐–—―−ー]|から)\s*(?:翌年?\s*)?(\d{1,2})\s*月/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function skipWhitespace(src: string, i: number): number {
  while (i < src.length && /\s/.test(src[i])) i++;
  return i;
}

/** src[i] から始まる JSON の文字列リテラルの終わり（閉じ引用符の次）を返す */
function scanString(src: string, i: number): number {
  if (src[i] !== '"') throw new ChouseisanParseError('string expected');
  i++;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"') return i + 1;
    i++;
  }
  throw new ChouseisanParseError('unterminated string');
}

/**
 * src[i] から始まる値の終わり（同じ深さの `,` か `}` の位置）を返す．
 * 文字列の中の括弧・カンマに惑わされないよう，文字列を読み飛ばしながら括弧の深さを数える
 * （正規表現の最長一致では，後ろの別の `}` まで取り込んでしまう）
 */
function scanValue(src: string, i: number): number {
  const stack: string[] = [];
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"') {
      i = scanString(src, i);
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch === '{' ? '}' : ']');
    } else if (ch === '}' || ch === ']') {
      if (stack.length === 0) {
        if (ch === '}') return i;
        throw new ChouseisanParseError('unbalanced bracket');
      }
      if (stack.pop() !== ch) throw new ChouseisanParseError('unbalanced bracket');
    } else if (ch === ',' && stack.length === 0) {
      return i;
    }
    i++;
  }
  throw new ChouseisanParseError('unterminated value');
}

/**
 * HTML から `window.Chouseisan = {...}` のトップレベルのキーと値を取り出す．
 * 値は JSON として読めるものだけを返す（読めない値は無視する．必要なキーが無ければ呼び出し側で失敗にする）
 * @param html - 調整さんの出欠表ページの HTML
 * @returns トップレベルのキー → 値
 */
export function extractChouseisanData(html: string): Record<string, unknown> {
  const marker = html.indexOf(ASSIGNMENT_MARKER);
  if (marker < 0) throw new ChouseisanParseError('data not found');

  let i = skipWhitespace(html, marker + ASSIGNMENT_MARKER.length);
  if (html[i] !== '=') throw new ChouseisanParseError('assignment expected');
  i = skipWhitespace(html, i + 1);
  if (html[i] !== '{') throw new ChouseisanParseError('object expected');
  i++;

  const result: Record<string, unknown> = {};
  for (;;) {
    i = skipWhitespace(html, i);
    if (html[i] === '}') return result;

    const keyEnd = scanString(html, i);
    let key: unknown;
    try {
      key = JSON.parse(html.slice(i, keyEnd));
    } catch {
      throw new ChouseisanParseError('invalid key');
    }
    i = skipWhitespace(html, keyEnd);
    if (html[i] !== ':') throw new ChouseisanParseError('colon expected');
    const valueStart = skipWhitespace(html, i + 1);
    const valueEnd = scanValue(html, valueStart);
    const raw = html.slice(valueStart, valueEnd).trim();
    if (typeof key === 'string') {
      try {
        result[key] = JSON.parse(raw);
      } catch {
        // JSON でない値（JavaScript の式等）は使わないため読み飛ばす
      }
    }

    i = valueEnd;
    if (html[i] === ',') i++;
  }
}

type DateParts = { year: number; month: number; day: number };

function parseDateKey(key: string): DateParts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

/** 暦の上で存在する日付なら UTC 0 時の時刻（ミリ秒）を返す */
function validDateMs({ year, month, day }: DateParts): number | null {
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return ms;
}

function toDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 年度（4 月始まり）の中の月の 1 日の時刻（ミリ秒）．monthIndex は 4 月を 0 とし，12 なら翌年度の 4 月 */
function fiscalMonthStartMs(fiscalYear: number, monthIndex: number): number {
  return Date.UTC(fiscalYear, 3 + monthIndex, 1);
}

/**
 * 年度の書かれたイベント名の月の範囲を，4 月を 0 とした月の番号で返す．
 * 年度の中で前後が逆の範囲（「1月〜4月」等）・ほかの月が先に書かれた名前は，どの年の月か決められないため null
 */
function fiscalMonthRange(normalizedTitle: string): { start: number; end: number } | null {
  const range = TITLE_MONTH_RANGE_PATTERN.exec(normalizedTitle);
  const firstMonth = TITLE_MONTH_PATTERN.exec(normalizedTitle);
  if (!range || !firstMonth || firstMonth.index < range.index) return null;
  const months = [Number(range[1]), Number(range[2])];
  if (months.some((m) => m < 1 || m > 12)) return null;
  const [start, end] = months.map((m) => (m + 8) % 12);
  return start <= end ? { start, end } : null;
}

/**
 * 年の書かれていない候補の年を決める基準日を求める．
 * イベント名に「2026年」「12月」があればそれを優先する（登録した日と練習月が離れていても合うように）．
 * 「2026年度」は 4 月始まりとし，1〜3 月は翌年にする（年と年度の両方があれば年を使う）．
 * 「2026年度 4月〜3月」のような月の範囲は，範囲のまん中を基準にする．
 * @param title - イベント名
 * @param referenceDate - 基準にする日付（YYYY-MM-DD．出欠表を登録した日）
 * @returns 基準日（YYYY-MM-DD）
 */
export function resolveAnchorDate(title: string, referenceDate: string): string {
  const ref = parseDateKey(referenceDate);
  if (!ref) throw new ChouseisanParseError('invalid reference date');
  const normalized = title.normalize('NFKC');
  const yearMatch = TITLE_YEAR_PATTERN.exec(normalized);
  const monthMatch = TITLE_MONTH_PATTERN.exec(normalized.replace(TITLE_YEAR_PATTERN, ''));
  const titleMonth = monthMatch ? Number(monthMatch[1]) : null;
  const month = titleMonth !== null && titleMonth >= 1 && titleMonth <= 12 ? titleMonth : null;
  const fiscalYearMatch = yearMatch ? null : TITLE_FISCAL_YEAR_PATTERN.exec(normalized);

  if (yearMatch) {
    // 年だけのときは年の中ほどを基準にする（年またぎの候補でも近い年を選べる）
    return toDateKey(Date.UTC(Number(yearMatch[1]), (month ?? 7) - 1, 15));
  }
  if (fiscalYearMatch) {
    const fiscalYear = Number(fiscalYearMatch[1]);
    const range = fiscalMonthRange(normalized);
    if (month === null || range) {
      const { start, end } = range ?? { start: 0, end: 11 };
      // 年度だけのときは年度全体（4/1 と翌年 4/1 の中間．9/30，うるう日を含む年度は 10/1），範囲があればその中間を基準にする．
      // 年度全体では 1 日でもずれると，曜日の無い 4/1 か 3/31 が年度の外の年になる
      return toDateKey((fiscalMonthStartMs(fiscalYear, start) + fiscalMonthStartMs(fiscalYear, end + 1)) / 2);
    }
    return toDateKey(Date.UTC(month <= 3 ? fiscalYear + 1 : fiscalYear, month - 1, 15));
  }
  if (month !== null) {
    // 月だけのときは，登録した日に最も近いその月にする（12 月に登録した「1月」は翌年）
    const refMs = Date.UTC(ref.year, ref.month - 1, ref.day);
    const candidates = [ref.year - 1, ref.year, ref.year + 1].map((y) => Date.UTC(y, month - 1, 15));
    const best = candidates.reduce((a, b) => (Math.abs(b - refMs) < Math.abs(a - refMs) ? b : a));
    return toDateKey(best);
  }
  return referenceDate;
}

/**
 * 候補の文字列から日付と時間帯を読み取る．
 * 年が書かれていなければ，基準日に近い年（前年・同年・翌年）のうち，曜日が書かれていれば
 * 曜日の合うものを選ぶ（年をまたぐ月の候補にも対応する）．
 * @param label - 候補の文字列（例: 「12/2(水) 18:00-19:30」）
 * @param anchorDate - 基準日（YYYY-MM-DD．{@link resolveAnchorDate} の結果）
 * @returns 日付（読めなければ null）と時間帯（無ければ null）
 */
export function parseChoiceLabel(
  label: string,
  anchorDate: string,
): { date: string | null; timeLabel: string | null } {
  const anchor = parseDateKey(anchorDate);
  const m = CHOICE_DATE_PATTERN.exec(label.normalize('NFKC'));
  if (!anchor || !m) return { date: null, timeLabel: null };

  const month = Number(m[2]);
  const day = Number(m[3]);
  const weekday = m[4] ? WEEKDAY_CHARS.indexOf(m[4]) : null;
  const rest = m[5].trim();
  const timeLabel = rest ? truncateText(rest, ATTENDANCE_TIME_LABEL_MAX_LENGTH) : null;

  const years = m[1] ? [Number(m[1])] : [anchor.year - 1, anchor.year, anchor.year + 1];
  const candidates = years
    .map((year) => validDateMs({ year, month, day }))
    .filter((ms): ms is number => ms !== null);
  if (candidates.length === 0) return { date: null, timeLabel };

  const anchorMs = Date.UTC(anchor.year, anchor.month - 1, anchor.day);
  const sameWeekday = weekday === null ? [] : candidates.filter((ms) => new Date(ms).getUTCDay() === weekday);
  const pool = sameWeekday.length > 0 ? sameWeekday : candidates;
  const best = pool.reduce((a, b) => (Math.abs(b - anchorMs) < Math.abs(a - anchorMs) ? b : a));
  // 基準日から 1 年以上離れた候補は年の推定を誤っている可能性が高いため日付不明にする
  if (!m[1] && Math.abs(best - anchorMs) > 366 * DAY_MS) return { date: null, timeLabel };
  return { date: toDateKey(best), timeLabel };
}

function toAnswer(value: unknown): AttendanceAnswer | null {
  switch (value) {
    case ATTENDANCE_ANSWER.NONE:
    case ATTENDANCE_ANSWER.YES:
    case ATTENDANCE_ANSWER.MAYBE:
    case ATTENDANCE_ANSWER.NO:
      return value;
    default:
      return null;
  }
}

function readChoices(data: Record<string, unknown>, event: Record<string, unknown>): Record<string, unknown>[] {
  const raw = Array.isArray(data.choices) ? data.choices : event.choices;
  if (!Array.isArray(raw)) throw new ChouseisanParseError('choices not found');
  if (raw.length > ATTENDANCE_MAX_CHOICES) throw new ChouseisanParseError('too many choices');
  if (!raw.every(isRecord)) throw new ChouseisanParseError('invalid choice');
  // num（1 始まりの並び順）があればその順にする（kouho は choices と同じ順のため）
  return [...raw].sort((a, b) => {
    const an = typeof a.num === 'number' ? a.num : 0;
    const bn = typeof b.num === 'number' ? b.num : 0;
    return an - bn;
  });
}

/**
 * 調整さんの出欠表ページの HTML を読み取る
 * @param html - 調整さんの出欠表ページの HTML
 * @param referenceDate - 年の書かれていない候補の年を決める基準日（YYYY-MM-DD．出欠表を登録した日）
 * @returns 出欠表（候補は日付を読めなければ date が null）
 * @throws ChouseisanParseError - ページの形が想定と違うとき
 */
export function parseChouseisanHtml(html: string, referenceDate: string): ChouseisanSheet {
  const data = extractChouseisanData(html);
  const event = data.event;
  if (!isRecord(event)) throw new ChouseisanParseError('event not found');

  const title = typeof event.name === 'string' ? truncateText(event.name.trim(), ATTENDANCE_TITLE_MAX_LENGTH) : '';
  const updatedAt =
    typeof event.upd_datetime === 'string' && !Number.isNaN(Date.parse(event.upd_datetime))
      ? new Date(event.upd_datetime).toISOString()
      : null;

  const anchorDate = resolveAnchorDate(title, referenceDate);
  const choices: ChouseisanChoice[] = readChoices(data, event).map((c, position) => {
    if (typeof c.choice !== 'string') throw new ChouseisanParseError('invalid choice label');
    const label = truncateText(c.choice.trim(), ATTENDANCE_CHOICE_LABEL_MAX_LENGTH);
    return { position, label, ...parseChoiceLabel(label, anchorDate) };
  });

  const members = event.members;
  if (!Array.isArray(members)) throw new ChouseisanParseError('members not found');
  if (members.length > ATTENDANCE_MAX_RESPONDENTS) throw new ChouseisanParseError('too many members');

  const seen = new Set<string>();
  const respondents: ChouseisanRespondent[] = members.map((member, position) => {
    if (!isRecord(member)) throw new ChouseisanParseError('invalid member');
    const id = member.id;
    if ((typeof id !== 'number' && typeof id !== 'string') || String(id) === '') {
      throw new ChouseisanParseError('invalid member id');
    }
    const sourceMemberId = String(id);
    if (seen.has(sourceMemberId)) throw new ChouseisanParseError('duplicate member id');
    seen.add(sourceMemberId);

    if (typeof member.name !== 'string') throw new ChouseisanParseError('invalid member name');
    const comment =
      typeof member.comment === 'string' && member.comment.trim() !== ''
        ? truncateText(member.comment.trim(), ATTENDANCE_COMMENT_MAX_LENGTH)
        : null;

    const kouho = member.kouho;
    if (!Array.isArray(kouho)) throw new ChouseisanParseError('invalid member answers');
    // 候補を後から足した出欠表では，足す前の回答者の回答が短いことがあるため未回答で埋める
    if (kouho.length > choices.length) throw new ChouseisanParseError('answers longer than choices');
    const answers = choices.map((_, i) => {
      if (i >= kouho.length) return ATTENDANCE_ANSWER.NONE;
      const answer = toAnswer(kouho[i]);
      if (answer === null) throw new ChouseisanParseError('invalid answer value');
      return answer;
    });

    return {
      sourceMemberId,
      position,
      name: truncateText(member.name.trim(), ATTENDANCE_NAME_MAX_LENGTH),
      comment,
      answers,
    };
  });

  return { title, updatedAt, choices, respondents };
}

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { formatAttendanceChoiceLabel, type AppSheetSnapshot } from '@/utils/attendance-choice';

/** 編集中の候補 1 行（key は画面上の行の識別．保存済みの候補は id を持つ．時間帯が無ければ空文字） */
export type AppSheetDraftRow = { key: string; id: string | null; date: string; timeLabel: string };

/** 編集中の出欠表の名前・候補 */
export type AppSheetDraft = { title: string; rows: AppSheetDraftRow[] };

/** 編集を始めた後に，ほかの人が変えた内容（候補は表示名） */
export type AppSheetChanges = {
  added: string[];
  removed: string[];
  changed: { before: string; after: string }[];
  /** 新しい名前（変わっていなければ null） */
  title: string | null;
  /** ほかの人が変えた所を自分も変えて（消して）いて，自分の入力を残したか */
  keptMine: boolean;
};

type SavedChoice = AppSheetSnapshot['choices'][number];

/** 知らせに並べる候補の上限（追加・削除・変更ごと．超えた分は件数だけ出す） */
const MAX_LISTED_CHOICES = 3;

const labelOf = (c: SavedChoice) => formatAttendanceChoiceLabel(c.date, c.timeLabel);
const slotOf = (date: string, timeLabel: string) => `${date} ${timeLabel.trim()}`;

/** 保存済みの候補を編集中の行にする */
export function toDraftRow(choice: SavedChoice): AppSheetDraftRow {
  return { key: `saved-${choice.id}`, id: choice.id, date: choice.date, timeLabel: choice.timeLabel ?? '' };
}

/**
 * ほかの人が先に保存していたときに，今の内容（latest）を編集中の内容（draft）に取り込む．
 * - 足された候補は行に加え，消された候補は外す（id が無くなっていて，そのままでは保存できない）
 * - 変えられた日付・時間帯・名前は，自分が変えていなければ今の値にし，自分も変えていれば自分の入力を残す
 * - 自分が消した候補は，ほかの人が変えていても消したままにする
 * - 自分が足した候補と同じ日付・時間帯の候補がほかの人の変更でできたら，自分の行は除く（重なって保存できないため）
 * @param base - 編集を始めたとき（または前に取り込んだとき）の内容
 * @param draft - 編集中の内容
 * @param latest - 今の保存済みの内容
 */
export function mergeAppSheetDraft(
  base: AppSheetSnapshot,
  draft: AppSheetDraft,
  latest: AppSheetSnapshot,
): { draft: AppSheetDraft; changes: AppSheetChanges } {
  const baseById = new Map(base.choices.map((c) => [c.id, c]));
  const latestById = new Map(latest.choices.map((c) => [c.id, c]));
  const rowById = new Map(draft.rows.filter((r) => r.id !== null).map((r) => [r.id, r]));

  const added = latest.choices.filter((c) => !baseById.has(c.id));
  const removed = base.choices.filter((c) => !latestById.has(c.id));
  const changed: AppSheetChanges['changed'] = [];
  const mergedById = new Map<string, AppSheetDraftRow>();
  let keptMine = false;

  for (const now of latest.choices) {
    const before = baseById.get(now.id);
    if (!before || (before.date === now.date && before.timeLabel === now.timeLabel)) continue;
    changed.push({ before: labelOf(before), after: labelOf(now) });
    const mine = rowById.get(now.id);
    if (!mine) {
      keptMine = true;
      continue;
    }
    const date = mergeField(before.date, mine.date, now.date);
    const timeLabel = mergeField(before.timeLabel ?? '', mine.timeLabel, now.timeLabel ?? '');
    if (date.keptMine || timeLabel.keptMine) keptMine = true;
    mergedById.set(now.id, { ...mine, date: date.value, timeLabel: timeLabel.value });
  }

  const title = mergeField(base.title, draft.title, latest.title);
  if (title.keptMine) keptMine = true;

  const addedRows = added.map(toDraftRow);
  const takenSlots = new Set([...addedRows, ...mergedById.values()].map((r) => slotOf(r.date, r.timeLabel)));
  const rows = draft.rows.flatMap((row) => {
    if (row.id === null) return takenSlots.has(slotOf(row.date, row.timeLabel)) ? [] : [row];
    if (!latestById.has(row.id)) return [];
    return [mergedById.get(row.id) ?? row];
  });

  return {
    draft: { title: title.value, rows: [...rows, ...addedRows] },
    changes: {
      added: added.map(labelOf),
      removed: removed.map(labelOf),
      changed,
      title: latest.title === base.title ? null : latest.title,
      keptMine,
    },
  };
}

/** 1 つの欄を突き合わせる（keptMine は，ほかの人が別の値に変えていたが自分の入力を残したか） */
function mergeField(before: string, mine: string, now: string): { value: string; keptMine: boolean } {
  if (mine.trim() === before.trim()) return { value: now, keptMine: false };
  return { value: mine, keptMine: now !== before && mine.trim() !== now.trim() };
}

/** 「A」、「B」の形に並べる（多いときは「ほか N 件」） */
function listItems(items: string[]): string {
  const listed = items.slice(0, MAX_LISTED_CHOICES).join('、');
  const rest = items.length - MAX_LISTED_CHOICES;
  return rest > 0 ? `${listed}ほか ${rest} 件` : listed;
}

/** ほかの人の変更を取り込んだときの知らせ（何が変わったかと，もう一度保存すること） */
export function describeAppSheetChanges({ added, removed, changed, title, keptMine }: AppSheetChanges): string {
  const quote = (label: string) => `「${label}」`;
  const sentences: string[] = [ATTENDANCE_MESSAGES.sheetChanged];
  if (added.length > 0) sentences.push(`候補${listItems(added.map(quote))}が追加されています`);
  if (removed.length > 0) sentences.push(`候補${listItems(removed.map(quote))}が削除されています`);
  if (changed.length > 0) {
    const items = changed.map(({ before, after }) => `${quote(before)}→${quote(after)}`);
    sentences.push(`候補の日付・時間帯が変更されています（${listItems(items)}）`);
  }
  if (title !== null) sentences.push(`出欠表の名前が${quote(title)}に変更されています`);
  if (keptMine) sentences.push('あなたも変えた・消した所は、あなたの入力のままにしています');
  sentences.push('内容を確かめて、もう一度保存を押してください');
  return sentences.join('。');
}

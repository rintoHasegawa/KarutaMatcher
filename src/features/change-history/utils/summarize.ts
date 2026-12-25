import {
  actorLabel,
  diffFields,
  formatValue,
  matchSlot,
  playerName,
  sameValue,
  teamMatchLabel,
} from './describe-change';
import { APP_RESPONSE_ID_PREFIX, ATTENDANCE_SOURCE } from '@/constants/attendance';
import { formatJstDateTime } from '@/utils/jst-time';
import type { AuditChange, AuditNames, AuditOperation, RestoreItem } from './types';

type DataRecord = Record<string, unknown>;

/** 人の名前に「さん」を付ける（メールアドレスや「システム」等には付けない） */
function withHonorific(name: string): string {
  if (name.includes('@') || name === 'システム' || name === '退会済みユーザー') return `${name} `;
  // 表示名に既に「さん」が含まれる利用者で「○○さんさん」にしない
  return name.endsWith('さん') ? name : `${name}さん`;
}

/** 操作の種類（カードのアイコン・色に使う） */
export type OperationCategory =
  | 'match'
  | 'rest'
  | 'player'
  | 'grade'
  | 'member'
  | 'attendance'
  | 'settings'
  | 'restore';

/** 種類ごとのアイコン（絵文字）と色（Tailwind クラス） */
export const CATEGORY_STYLES: Record<OperationCategory, { icon: string; label: string; className: string }> = {
  match: { icon: '🎴', label: '対戦', className: 'bg-blue-100 text-blue-700' },
  rest: { icon: '💤', label: '休み', className: 'bg-sky-100 text-sky-700' },
  player: { icon: '👤', label: '選手', className: 'bg-green-100 text-green-700' },
  grade: { icon: '🏷️', label: '区分', className: 'bg-purple-100 text-purple-700' },
  member: { icon: '👥', label: 'メンバー', className: 'bg-orange-100 text-orange-700' },
  attendance: { icon: '📅', label: '出欠', className: 'bg-teal-100 text-teal-700' },
  settings: { icon: '⚙️', label: '設定', className: 'bg-gray-100 text-gray-700' },
  restore: { icon: '↩️', label: '元に戻す', className: 'bg-amber-100 text-amber-800' },
};

/** 名前を挙げて書く件数の上限（これより多いと件数でまとめる） */
const MAX_NAMED = 3;

function nameOf(data: DataRecord | null, key: string): string {
  const value = data?.[key];
  return typeof value === 'string' && value ? value : '（不明）';
}

function personName(data: DataRecord | null): string {
  return `${nameOf(data, 'name')}さん`;
}

function matchLabel(data: DataRecord | null, names: AuditNames): string {
  if (!data) return '対戦';
  return `${matchSlot(data)} ${playerName(names, data.player1_id)} vs ${playerName(names, data.player2_id)}`;
}

/**
 * 名前の一覧を「山田さん・佐藤さん」または「選手 5 人」の形にする
 * @param count - 全体の件数（labels が一部だけのときに渡す）
 */
function namedOrCount(labels: string[], counter: string, count = labels.length): string {
  return count <= MAX_NAMED ? labels.join('・') : counter.replace('{n}', String(count));
}

/** テンプレート参照（organizations.grade_template_id）の変更 */
function templateChange(change: AuditChange): { before: unknown; after: unknown } | null {
  if (change.tableName !== 'organizations' || change.action !== 'UPDATE') return null;
  if (sameValue(change.oldData?.grade_template_id, change.newData?.grade_template_id)) return null;
  return { before: change.oldData?.grade_template_id, after: change.newData?.grade_template_id };
}

/** アプリの出欠表への回答か（回答者 ID が 'app:' で始まる．調整さんの回答者 ID と区別する．Issue #274） */
function isAppAttendanceResponse(data: Record<string, unknown> | null | undefined): boolean {
  return typeof data?.source_member_id === 'string' && data.source_member_id.startsWith(APP_RESPONSE_ID_PREFIX);
}

/**
 * 候補の変更が調整さんからの取り込みか．候補の行には取り込み元が無いため，次の順に見分ける．
 * 1. 同じ操作に含まれる出欠表の行の source（列を足す前の記録には無く，その頃の出欠表はすべて調整さん）
 * 2. API が引いた出欠表の取り込み元（names.attendanceSheetSources）
 * 3. 同じ操作に含まれる，同じ出欠表の回答者 ID（調整さんの ID は 'app:' で始まらない）
 * どれでも分からなければ false（取り込みと断定せず，どちらにも当てはまる「追加・変更・削除」と書く）
 */
function isChouseisanChoice(change: AuditChange, operationChanges: AuditChange[], names: AuditNames): boolean {
  const sheetId = (change.newData ?? change.oldData)?.sheet_id;
  if (typeof sheetId !== 'string') return false;

  const sheetChange = operationChanges.find((c) => c.tableName === 'attendance_sheets' && c.recordId === sheetId);
  const sheet = sheetChange?.newData ?? sheetChange?.oldData;
  const source = sheet ? (sheet.source ?? ATTENDANCE_SOURCE.CHOUSEISAN) : names.attendanceSheetSources?.[sheetId];
  if (source !== undefined) return source === ATTENDANCE_SOURCE.CHOUSEISAN;

  return operationChanges.some((c) => {
    if (c.tableName !== 'attendance_responses') return false;
    const data = c.newData ?? c.oldData;
    return data?.sheet_id === sheetId && typeof data.source_member_id === 'string' && !isAppAttendanceResponse(data);
  });
}

/** 操作の主な種類 */
export function operationCategory(operation: Pick<AuditOperation, 'changes' | 'tables' | 'restoreOf'>): OperationCategory {
  if (operation.restoreOf) return 'restore';
  const tables = new Set(operation.tables);
  if (operation.changes.some((c) => templateChange(c)) || tables.has('grade_templates') || tables.has('grade_options')) {
    return 'grade';
  }
  if (tables.has('matches') || tables.has('team_matches')) return 'match';
  if (tables.has('match_rests')) return 'rest';
  if (tables.has('players')) return 'player';
  if (tables.has('memberships')) return 'member';
  if ([...tables].some((t) => t.startsWith('attendance_'))) return 'attendance';
  return 'settings';
}

/** 選手の更新の動詞（削除・削除の取り消し・編集） */
function playerUpdateKind(change: AuditChange): 'delete' | 'undelete' | 'edit' {
  const before = change.oldData?.deleted_at ?? null;
  const after = change.newData?.deleted_at ?? null;
  if (!before && after) return 'delete';
  if (before && !after) return 'undelete';
  return 'edit';
}

/** 対戦の更新の動詞（結果の記録・結果の修正・その他の変更） */
function matchUpdateKind(change: AuditChange): 'record' | 'fix' | 'edit' {
  const before = change.oldData ?? {};
  const after = change.newData ?? {};
  const resultChanged = !sameValue(before.winner_id, after.winner_id) || !sameValue(before.card_diff, after.card_diff);
  if (!resultChanged) return 'edit';
  return before.winner_id == null && before.card_diff == null ? 'record' : 'fix';
}

/** 1 件だけの選手の編集を「山田さんの級を B級→A級 に変更」の形にする */
function describePlayerEdit(change: AuditChange, names: AuditNames): string {
  const diffs = diffFields('players', change.oldData, change.newData, names);
  const name = personName(change.newData);
  if (diffs.length === 1) return `${name}の${diffs[0].label}を ${diffs[0].before}→${diffs[0].after} に変更`;
  return `${name}の情報（${diffs.map((d) => d.label).join('・')}）を変更`;
}

/** 元に戻す操作の要約（日時指定・元の操作・元の操作が引けないときの 3 通り） */
function summarizeRestoreOperation(
  operation: AuditOperation,
  restore: NonNullable<AuditOperation['restoreOf']>,
  names: AuditNames,
): string {
  const since = restore.mode === 'since' && typeof restore.since === 'string' ? restore.since : null;
  if (since) return `${formatJstDateTime(since)} 以降の変更を元に戻しました（${operation.changeCount} 件）`;
  const original = operation.restoredOperation;
  if (original) {
    return `${withHonorific(actorLabel(original, names))}の「${summarizeOperation(original, names)}」を元に戻しました`;
  }
  // 元の操作のログが引けない（保存期間切れ等）ときは，この操作で変わった内容で示す
  return `元に戻しました（${summarizeOperation({ ...operation, restoreOf: null }, names)}）`;
}

/** テンプレートの付け替えを含む操作は，区分の作り直し等をまとめて 1 文にする（含まなければ null） */
function summarizeTemplateChange(operation: AuditOperation, names: AuditNames): string | null {
  // 別のプリセットの適用は参照を「一度 NULL にする → 新しい ID にする」の 2 回変えるため，最後の変更を使う
  const template = operation.changes.map(templateChange).filter((t) => t !== null).at(-1);
  if (!template) return null;
  // 変更は古い順に件数の上限まで届く．途中で切れていると，NULL の後の付け替えが届いていないことがある
  if (!template.after && operation.changes.length < operation.changeCount) return '区分テンプレートを変更';
  const after = formatValue('organizations', 'grade_template_id', template.after, names);
  return template.after ? `区分テンプレートを『${after}』に変更` : '区分テンプレートを「なし」に変更';
}

/** 変更を「テーブル:種類」で分ける（選手・対戦の更新は動詞ごと，出欠表の候補は調整さんの取り込みかどうかでも分ける） */
function groupChanges(changes: AuditChange[], names: AuditNames): Map<string, AuditChange[]> {
  const groups = new Map<string, AuditChange[]>();
  const add = (key: string, change: AuditChange) => groups.set(key, [...(groups.get(key) ?? []), change]);
  for (const c of changes) {
    if (c.tableName === 'players' && c.action === 'UPDATE') add(`players:${playerUpdateKind(c)}`, c);
    else if (c.tableName === 'matches' && c.action === 'UPDATE') add(`matches:${matchUpdateKind(c)}`, c);
    else if (c.tableName === 'attendance_choices' && isChouseisanChoice(c, changes, names)) {
      add(`attendance_choices:chouseisan:${c.action}`, c);
    }
    else add(`${c.tableName}:${c.action}`, c);
  }
  return groups;
}

/**
 * 1 つの種類の変更を 1 文にする
 * @param key - groupChanges の分類キー（例: `players:INSERT`）
 * @param changes - その種類の変更（1 件以上）
 * @param n - 文に書く件数（changes が操作の一部だけのときは操作全体の件数）
 */
function describeGroup(key: string, changes: AuditChange[], n: number, names: AuditNames): string {
  const first = changes[0];
  const data = first.newData ?? first.oldData;
  const people = changes.map((c) => personName(c.newData ?? c.oldData));
  switch (key) {
    case 'players:INSERT':
      return `${namedOrCount(people, '選手 {n} 人', n)}を登録`;
    case 'players:delete':
      return `${namedOrCount(people, '選手 {n} 人', n)}を削除`;
    case 'players:undelete':
      return `${namedOrCount(people, '選手 {n} 人', n)}の削除を取り消し`;
    case 'players:edit':
      return n === 1 ? describePlayerEdit(first, names) : `選手 ${n} 人の情報を変更`;
    case 'players:DELETE':
      return `${namedOrCount(people, '選手 {n} 人', n)}を完全に削除`;
    case 'matches:INSERT':
      return n === 1 ? `${matchLabel(data, names)} を作成` : `対戦を ${n} 件作成`;
    case 'matches:record':
      return n === 1 ? `${matchLabel(data, names)} の結果を記録` : `対戦結果を ${n} 件記録`;
    case 'matches:fix':
      return n === 1 ? `${matchLabel(data, names)} の結果を修正` : `対戦結果を ${n} 件修正`;
    case 'matches:edit':
      return n === 1 ? `${matchLabel(data, names)} を変更` : `対戦を ${n} 件変更`;
    case 'matches:DELETE':
      return n === 1 ? `${matchLabel(data, names)} を削除` : `対戦を ${n} 件削除`;
    case 'team_matches:INSERT':
      return n === 1 ? `${teamMatchLabel(data ?? {})} を作成` : `団体戦を ${n} 件作成`;
    case 'team_matches:UPDATE':
      return n === 1 ? `${teamMatchLabel(data ?? {})} を変更` : `団体戦を ${n} 件変更`;
    case 'team_matches:DELETE':
      return n === 1 ? `${teamMatchLabel(data ?? {})} を解除` : `団体戦を ${n} 件解除`;
    case 'match_rests:INSERT':
      return n === 1 ? `${matchSlot(data ?? {})} の休みに ${playerName(names, data?.player_id)} を設定` : `休みを ${n} 件設定`;
    case 'match_rests:UPDATE':
      return n === 1
        ? `${matchSlot(data ?? {})} の休みを ${playerName(names, first.oldData?.player_id)}→${playerName(names, first.newData?.player_id)} に変更`
        : `休みを ${n} 件変更`;
    case 'match_rests:DELETE':
      return n === 1 ? `${matchSlot(data ?? {})} の休みを解除` : `休みを ${n} 件解除`;
    case 'grade_options:INSERT':
      return n === 1 ? `区分「${nameOf(data, 'label')}」を追加` : `区分を ${n} 件追加`;
    case 'grade_options:UPDATE':
      return n === 1 ? `区分「${nameOf(data, 'label')}」を変更` : `区分を ${n} 件変更（並べ替え等）`;
    case 'grade_options:DELETE':
      return n === 1 ? `区分「${nameOf(data, 'label')}」を削除` : `区分を ${n} 件削除`;
    case 'grade_templates:INSERT':
      return `区分テンプレート「${nameOf(data, 'name')}」を作成`;
    case 'grade_templates:DELETE':
      return `区分テンプレート「${nameOf(data, 'name')}」を削除`;
    case 'attendance_sheets:INSERT':
      return `出欠表「${nameOf(data, 'title')}」を登録`;
    case 'attendance_sheets:UPDATE':
      return `出欠表の名前を「${nameOf(first.oldData, 'title')}」→「${nameOf(first.newData, 'title')}」に変更`;
    case 'attendance_sheets:DELETE':
      return `出欠表「${nameOf(data, 'title')}」を削除`;
    case 'attendance_choices:chouseisan:INSERT':
      return `出欠表の候補を ${n} 件取り込み`;
    case 'attendance_choices:chouseisan:UPDATE':
      return `出欠表の候補を ${n} 件更新`;
    // アプリの出欠表（Issue #274）と，取り込み元が分からない候補
    case 'attendance_choices:INSERT':
      return `出欠表の候補を ${n} 件追加`;
    case 'attendance_choices:UPDATE':
      return `出欠表の候補を ${n} 件変更`;
    case 'attendance_choices:chouseisan:DELETE':
    case 'attendance_choices:DELETE':
      return `出欠表の候補を ${n} 件削除`;
    case 'attendance_responses:INSERT': {
      // アプリの出欠表の回答（回答用 URL・Issue #274）は取り込みではないため書き分ける
      const verb = isAppAttendanceResponse(data) ? '回答' : '取り込み';
      return n === 1 ? `${nameOf(data, 'name')} の出欠を${verb}` : `出欠の回答を ${n} 人分${verb}`;
    }
    case 'attendance_responses:UPDATE':
      return n === 1 ? `${nameOf(data, 'name')} の出欠を更新` : `出欠の回答を ${n} 人分更新`;
    case 'attendance_responses:DELETE':
      return n === 1 ? `${nameOf(data, 'name')} の出欠を削除` : `出欠の回答を ${n} 人分削除`;
    case 'memberships:INSERT':
      return `${formatValue('memberships', 'user_id', data?.user_id, names)} をメンバーに追加`;
    case 'memberships:UPDATE': {
      // 権限の変更と選手の結びつけのどちらもありうるため，変わった列だけを書く
      const diffs = diffFields('memberships', first.oldData, first.newData, names);
      const changed = diffs.map((d) => `${d.label}を ${d.before}→${d.after}`).join('、');
      return `${formatValue('memberships', 'user_id', data?.user_id, names)} の${changed} に変更`;
    }
    case 'memberships:DELETE':
      return `${formatValue('memberships', 'user_id', data?.user_id, names)} をメンバーから外す`;
    case 'organizations:UPDATE': {
      const diffs = diffFields('organizations', first.oldData, first.newData, names);
      const sort = diffs.find((d) => d.field === 'sort_order');
      if (sort && diffs.length === 1) return `並び順を${sort.before}から${sort.after}に変更`;
      return `かるた会の設定（${diffs.map((d) => d.label).join('・')}）を変更`;
    }
    default:
      return `${n} 件を変更`;
  }
}

/**
 * 操作の要約（カードの 1 行）．
 * 種類ごとに数え，1〜3 件なら名前で，それより多ければ件数で書く．多い順に 2 種類まで出し，残りは「ほか」とする．
 * 例: 「対戦を 20 件作成」「山田さんの級を B級→A級 に変更」「区分テンプレートを『かるた会用』に変更」
 */
export function summarizeOperation(operation: AuditOperation, names: AuditNames): string {
  if (operation.restoreOf) return summarizeRestoreOperation(operation, operation.restoreOf, names);

  const template = summarizeTemplateChange(operation, names);
  if (template) return template;

  const groups = groupChanges(operation.changes, names);
  const total = operation.changeCount;
  const scale = (n: number) => (operation.changes.length < total && groups.size === 1 ? total : n);

  const sentences = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([key, changes]) => describeGroup(key, changes, scale(changes.length), names));

  if (sentences.length === 0) return `${total} 件の変更`;
  const shown = sentences.slice(0, 2).join('、');
  return sentences.length > 2 ? `${shown} ほか` : shown;
}

/** 確認画面の要約の 1 行 */
export type RestoreSummaryLine = {
  /** change: 戻る内容 / warn: 戻さない・戻せないもの / muted: 補足 */
  tone: 'change' | 'warn' | 'muted';
  text: string;
};

/** 確認画面の要約（種類ごとに集計した平易な文） */
export type RestoreSummary = {
  lines: RestoreSummaryLine[];
  conflictCount: number;
  errorCount: number;
  applicableCount: number;
};

const ERROR_REASON_TEXT: Record<string, string> = {
  unique_violation: '同じ枠に別のデータがあるため',
  foreign_key_violation: '参照している選手・区分が無い、または他のデータから使われているため',
};

/** 復元で変わる行を，テーブル（と種類）で絞り込む */
type SelectApplied = (table: string, kind?: RestoreItem['kind']) => RestoreItem[];

function changeLine(text: string): RestoreSummaryLine {
  return { tone: 'change', text };
}

/** 区分テンプレート: 会の参照の付け替えを主語にし，区分の作り直し・削除は括弧で添える */
function gradeRestoreLines(by: SelectApplied, names: AuditNames): RestoreSummaryLine[] {
  const lines: RestoreSummaryLine[] = [];
  const org = by('organizations')[0];
  const optionsCreated = by('grade_options', 'insert').length;
  const optionsDeleted = by('grade_options', 'delete').length;
  const optionsNote = [
    optionsCreated > 0 ? `区分 ${optionsCreated} 件を作り直し` : '',
    optionsDeleted > 0 ? `区分 ${optionsDeleted} 件を削除` : '',
  ].filter(Boolean).join('、');
  if (org) {
    const target = org.target?.grade_template_id;
    const label = target ? `『${formatValue('organizations', 'grade_template_id', target, names)}』` : '「なし」';
    lines.push(changeLine(`区分テンプレートが${label}に戻ります${optionsNote ? `（${optionsNote}）` : ''}`));
  } else if (optionsNote) {
    lines.push(changeLine(`${optionsNote}します`));
  }
  const optionsUpdated = by('grade_options', 'update').length;
  if (optionsUpdated > 0) lines.push(changeLine(`区分 ${optionsUpdated} 件の名前・並びが戻ります`));
  return lines;
}

/** 1 人の選手の編集を「山田さんの級が A級→B級 に戻ります」の形にする */
function describePlayerRestore(item: RestoreItem, names: AuditNames): string {
  const diffs = diffFields('players', item.current, item.target, names);
  const name = personName(item.target);
  if (diffs.length === 1) return `${name}の${diffs[0].label}が ${diffs[0].before}→${diffs[0].after} に戻ります`;
  return `${name}の情報（${diffs.map((d) => d.label).join('・')}）が戻ります`;
}

function playerRestoreLines(by: SelectApplied, names: AuditNames): RestoreSummaryLine[] {
  const namedLine = (list: RestoreItem[], suffix: string): RestoreSummaryLine[] => {
    if (list.length === 0) return [];
    const labels = list.map((i) => personName(i.target ?? i.current));
    return [changeLine(`${namedOrCount(labels, '選手 {n} 人')}${suffix}`)];
  };
  const updates = by('players', 'update');
  const undeleted = updates.filter((i) => i.current?.deleted_at && !i.target?.deleted_at);
  const redeleted = updates.filter((i) => !i.current?.deleted_at && i.target?.deleted_at);
  const edited = updates.filter((i) => !undeleted.includes(i) && !redeleted.includes(i));
  const editedLines =
    edited.length > MAX_NAMED
      ? [changeLine(`選手 ${edited.length} 人の情報（級・区分など）が戻ります`)]
      : edited.map((i) => changeLine(describePlayerRestore(i, names)));
  return [
    ...namedLine(by('players', 'insert'), 'が戻ります'),
    ...namedLine(by('players', 'delete'), 'が消えます'),
    ...namedLine(undeleted, 'の削除が取り消されます'),
    ...namedLine(redeleted, 'が削除済みに戻ります'),
    ...editedLines,
  ];
}

/** 対戦・団体戦・休み（1 件ならどの枠かを，複数なら件数を書く） */
function matchRestoreLines(by: SelectApplied, names: AuditNames): RestoreSummaryLine[] {
  const countLine = (list: RestoreItem[], one: (i: RestoreItem) => string, many: string): RestoreSummaryLine[] => {
    if (list.length === 0) return [];
    return [changeLine(list.length === 1 ? one(list[0]) : many.replace('{n}', String(list.length)))];
  };
  return [
    ...countLine(by('matches', 'insert'), (i) => `${matchLabel(i.target, names)} が戻ります`, '対戦が {n} 件戻ります'),
    ...countLine(by('matches', 'delete'), (i) => `${matchLabel(i.current, names)} が消えます`, '対戦が {n} 件消えます'),
    ...countLine(
      by('matches', 'update'),
      (i) => `${matchLabel(i.target, names)} の結果などが元に戻ります`,
      '対戦 {n} 件の結果などが元に戻ります',
    ),
    ...countLine(by('team_matches', 'insert'), (i) => `${teamMatchLabel(i.target ?? {})} が戻ります`, '団体戦が {n} 件戻ります'),
    ...countLine(by('team_matches', 'delete'), (i) => `${teamMatchLabel(i.current ?? {})} が解除されます`, '団体戦が {n} 件解除されます'),
    ...countLine(by('team_matches', 'update'), (i) => `${teamMatchLabel(i.target ?? {})} のチーム名が戻ります`, '団体戦 {n} 件のチーム名が戻ります'),
    ...countLine(by('match_rests', 'insert'), (i) => `${matchSlot(i.target ?? {})} の休みが戻ります`, '休みの設定が {n} 件戻ります'),
    ...countLine(by('match_rests', 'delete'), (i) => `${matchSlot(i.current ?? {})} の休みが解除されます`, '休みの設定が {n} 件消えます'),
    ...countLine(by('match_rests', 'update'), (i) => `${matchSlot(i.target ?? {})} の休みの選手が戻ります`, '休みの設定が {n} 件変わります'),
  ];
}

/** 戻さない・戻せないもの */
function unrestoredLines(items: RestoreItem[], force: boolean): RestoreSummaryLine[] {
  const lines: RestoreSummaryLine[] = [];
  const conflicts = items.filter((i) => i.status === 'conflict');
  if (conflicts.length > 0 && !force) {
    lines.push({ tone: 'warn', text: `${conflicts.length} 件は後から変更されているため戻しません` });
  }
  const errors = items.filter((i) => i.status === 'error');
  const errorReasons = new Map<string, number>();
  errors.forEach((i) => errorReasons.set(i.reason ?? 'failed', (errorReasons.get(i.reason ?? 'failed') ?? 0) + 1));
  for (const [reason, count] of errorReasons) {
    lines.push({ tone: 'warn', text: `${count} 件は${ERROR_REASON_TEXT[reason] ?? ''}戻せません` });
  }
  const members = items.filter((i) => i.status === 'excluded' && i.tableName === 'memberships').length;
  if (members > 0) lines.push({ tone: 'muted', text: `メンバーの変更 ${members} 件は戻せません` });
  const attendance = items.filter((i) => i.status === 'excluded' && i.tableName.startsWith('attendance_')).length;
  if (attendance > 0) {
    lines.push({
      tone: 'muted',
      text: `出欠の変更 ${attendance} 件は戻せません（調整さんの出欠表は取り込み直し、アプリの出欠表は出欠表の画面で直してください）`,
    });
  }
  const orgSettings = items.some(
    (i) =>
      i.tableName === 'organizations' &&
      (i.reason === 'org_settings_not_restorable' || i.reason === 'org_other_settings_kept'),
  );
  if (orgSettings) lines.push({ tone: 'muted', text: '並び順などのかるた会の設定は今のまま残ります' });
  const noops = items.filter((i) => i.status === 'noop').length;
  if (noops > 0) lines.push({ tone: 'muted', text: `${noops} 件はすでに元の状態です` });
  const forbidden = items.filter((i) => i.status === 'forbidden').length;
  if (forbidden > 0) lines.push({ tone: 'muted', text: `${forbidden} 件は対象外です` });
  return lines;
}

/**
 * 復元のプレビューを種類ごとに集計した要約にする．
 * 例: 「対戦が 2 件消えます」「山田さんの級が A級→B級 に戻ります」「区分テンプレートが『かるた会用』に戻ります（区分 5 件を作り直し）」
 * @param force - 競合した行も戻す指定か（戻る件数に含める）
 */
export function summarizeRestore(items: RestoreItem[], names: AuditNames, force: boolean): RestoreSummary {
  const applied = items.filter((i) => i.status === 'ok' || (force && i.status === 'conflict'));
  const by: SelectApplied = (table, kind) =>
    applied.filter((i) => i.tableName === table && (kind === undefined || i.kind === kind));

  const restored = [
    ...gradeRestoreLines(by, names),
    ...playerRestoreLines(by, names),
    ...matchRestoreLines(by, names),
  ];
  // テンプレート自体の復元は，ほかに戻るものが無いときだけ書く
  const templates = by('grade_templates').length;
  if (restored.length === 0 && templates > 0) {
    restored.push(changeLine(`区分テンプレート ${templates} 件が戻ります`));
  }

  return {
    lines: [...restored, ...unrestoredLines(items, force)],
    conflictCount: items.filter((i) => i.status === 'conflict').length,
    errorCount: items.filter((i) => i.status === 'error').length,
    applicableCount: applied.length,
  };
}

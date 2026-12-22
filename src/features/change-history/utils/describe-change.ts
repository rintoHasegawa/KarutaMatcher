import {
  AUDIT_TABLE_LABELS,
  ORG_RESTORABLE_FIELDS,
  RESTORABLE_AUDIT_TABLES,
  type AuditTable,
} from '@/constants/audit';
import { ATTENDANCE_ANSWER_MARKS, type AttendanceAnswer } from '@/constants/attendance';
import { RANK_LABELS, type Rank } from '@/constants/rank';

import { formatJstDateTime } from '@/utils/jst-time';
import type { AuditChange, AuditNames, AuditOperation, RestoreItem } from './types';

type DataRecord = Record<string, unknown>;

/** 画面に出さない列（ID・所属・最終更新者は変更内容として意味を持たない） */
const HIDDEN_FIELDS = new Set(['id', 'org_id', 'updated_by', 'created_at']);

/** テーブルごとの列の表示名（ここに無い列は列名のまま表示する） */
const FIELD_LABELS: Record<string, Record<string, string>> = {
  players: {
    name: '名前',
    name_kana: '読み',
    rank: '級',
    grade_option_id: '区分',
    is_guest: 'ゲスト',
    guest_org_name: '所属かるた会',
    is_active: '参加状態',
    deleted_at: '削除',
  },
  matches: {
    date: '日付',
    match_no: '試合番号',
    player1_id: '選手1',
    player2_id: '選手2',
    winner_id: '勝者',
    card_diff: '枚数差',
    note: '備考',
    player1_rank: '選手1の級',
    player2_rank: '選手2の級',
    is_locked: '編集保護',
    team_match_id: '団体戦',
  },
  team_matches: { date: '日付', team1_name: 'チームA', team2_name: 'チームB' },
  match_rests: { date: '日付', match_no: '試合番号', player_id: '選手' },
  grade_templates: { name: 'テンプレート名' },
  grade_options: { label: '区分名', sort_order: '並び順', template_id: 'テンプレート' },
  memberships: { user_id: 'メンバー', role: '権限', player_id: '選手' },
  organizations: { name: 'かるた会名', grade_template_id: '区分テンプレート', sort_order: '並び順' },
  attendance_sheets: { title: '名前', source: '取り込み元', source_hash: '調整さんの出欠表', fetched_at: '取り込み日時', source_updated_at: '調整さんの更新日時' },
  attendance_choices: { label: '候補', date: '日付', time_label: '時間帯', position: '並び順', sheet_id: '出欠表' },
  attendance_responses: {
    name: '名前',
    name_key: '照合用の名前',
    comment: 'コメント',
    answers: '回答',
    player_id: '選手',
    position: '並び順',
    source_member_id: '調整さんの回答者',
    sheet_id: '出欠表',
  },
};

const ROLE_LABELS: Record<string, string> = {
  admin: '管理者',
  master: 'マスター',
  editor: '編集メンバー',
  viewer: '閲覧メンバー',
};

const SORT_FIELD_LABELS: Record<string, string> = { name: '名前', rank: '級', grade: '区分' };

const UNKNOWN = '（不明）';
const NONE = '（なし）';

/** 1 列分の変更（表示用） */
export type FieldDiff = { field: string; label: string; before: string; after: string };

function tableLabel(table: string): string {
  return AUDIT_TABLE_LABELS[table as AuditTable] ?? table;
}

/** 選手 ID を名前にする（引けなければ「（不明）」） */
export function playerName(names: AuditNames, id: unknown): string {
  return typeof id === 'string' ? (names.players[id] ?? UNKNOWN) : NONE;
}

function userName(names: AuditNames, id: unknown): string {
  return typeof id === 'string' ? (names.users[id] ?? '退会済みユーザー') : NONE;
}

function formatDate(value: unknown): string {
  return typeof value === 'string' ? value.replaceAll('-', '/') : UNKNOWN;
}

/** 日時を「2026/12/16 10:05」の形にする（日本時間） */
export const formatDateTime = formatJstDateTime;

/** 並び順（["name","rank","grade"]）を「『名前・級・区分』」の形にする */
function formatSortOrder(value: unknown): string {
  if (!Array.isArray(value)) return String(value);
  return `『${value.map((v) => SORT_FIELD_LABELS[String(v)] ?? String(v)).join('・')}』`;
}

/** 列の値を人が読める形にする（ID は名前に引き直す） */
export function formatValue(table: string, field: string, value: unknown, names: AuditNames): string {
  if (value === null || value === undefined || value === '') return NONE;
  switch (field) {
    case 'player1_id':
    case 'player2_id':
    case 'winner_id':
    case 'player_id':
      return playerName(names, value);
    case 'grade_option_id':
      return typeof value === 'string' ? (names.gradeOptions[value] ?? UNKNOWN) : NONE;
    case 'template_id':
    case 'grade_template_id':
      return typeof value === 'string' ? (names.gradeTemplates[value] ?? UNKNOWN) : NONE;
    case 'user_id':
      return userName(names, value);
    case 'role':
      return ROLE_LABELS[String(value)] ?? String(value);
    case 'rank':
    case 'player1_rank':
    case 'player2_rank':
      return RANK_LABELS[value as Rank] ?? String(value);
    case 'date':
      return formatDate(value);
    case 'deleted_at':
      return typeof value === 'string' ? `削除済み（${formatDateTime(value)}）` : NONE;
    case 'card_diff':
      return `${String(value)}枚`;
    case 'team_match_id':
      // 団体戦の名前は対戦の行に無いため，含まれているかどうかだけを示す
      return '団体戦に含める';
    case 'sort_order':
      return table === 'organizations' ? formatSortOrder(value) : String(value);
    case 'answers':
      // 出欠の回答（候補の並び順ごとの 0〜3）を「○○×－」の形にする
      return Array.isArray(value)
        ? value.map((a) => ATTENDANCE_ANSWER_MARKS[a as AttendanceAnswer] ?? '?').join('')
        : String(value);
    case 'fetched_at':
    case 'source_updated_at':
      return typeof value === 'string' ? formatDateTime(value) : String(value);
  }
  if (typeof value === 'boolean') {
    if (field === 'is_active') return value ? 'アクティブ' : '非アクティブ';
    return value ? 'はい' : 'いいえ';
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** 2 つの値が同じか（jsonb の値どうしを比べる） */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * 変更前 → 変更後で値が変わった列の一覧を返す。片方が無い（作成・削除）場合は，もう片方の全列を出す。
 */
export function diffFields(
  table: string,
  before: DataRecord | null,
  after: DataRecord | null,
  names: AuditNames,
): FieldDiff[] {
  const fields = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const labels = FIELD_LABELS[table] ?? {};
  return [...fields]
    .filter((f) => !HIDDEN_FIELDS.has(f))
    .filter((f) => !before || !after || !sameValue(before[f], after[f]))
    .map((f) => ({
      field: f,
      label: labels[f] ?? f,
      before: before ? formatValue(table, f, before[f], names) : '',
      after: after ? formatValue(table, f, after[f], names) : '',
    }));
}

/** 対戦・休みの行の「2026/12/16 第3試合」 */
export function matchSlot(data: DataRecord): string {
  return `${formatDate(data.date)} 第${String(data.match_no ?? '?')}試合`;
}

/** 団体戦の「2026/12/16 団体戦 チームA vs チームB」（団体戦は試合番号を持たない） */
export function teamMatchLabel(data: DataRecord): string {
  return `${formatDate(data.date)} 団体戦 ${String(data.team1_name ?? UNKNOWN)} vs ${String(data.team2_name ?? UNKNOWN)}`;
}

/** 行そのものを指す呼び名（例: 「選手 山田」「2026/12/16 第3試合 山田 vs 佐藤」） */
function subject(table: string, data: DataRecord, names: AuditNames): string {
  switch (table) {
    case 'players':
      return `選手 ${String(data.name ?? UNKNOWN)}`;
    case 'matches':
      return `${matchSlot(data)} ${playerName(names, data.player1_id)} vs ${playerName(names, data.player2_id)}`;
    case 'match_rests':
      return `${matchSlot(data)} の休み（${playerName(names, data.player_id)}）`;
    case 'team_matches':
      return teamMatchLabel(data);
    case 'grade_templates':
      return `区分テンプレート「${String(data.name ?? UNKNOWN)}」`;
    case 'grade_options':
      return `区分「${String(data.label ?? UNKNOWN)}」`;
    case 'memberships':
      return `メンバー ${userName(names, data.user_id)}`;
    case 'organizations':
      return 'かるた会の設定';
    case 'attendance_sheets':
      return `出欠表「${String(data.title ?? UNKNOWN)}」`;
    case 'attendance_choices':
      return `出欠表の候補「${String(data.label ?? UNKNOWN)}」`;
    case 'attendance_responses':
      return `出欠の回答（${String(data.name ?? UNKNOWN)}）`;
    default:
      return tableLabel(table);
  }
}

function joinDiffs(diffs: FieldDiff[]): string {
  return diffs.map((d) => `${d.label}を ${d.before}→${d.after}`).join('、');
}

/** 更新の内容を文にする（削除・削除の取り消し・結果の記録は専用の言い回しにする） */
function describeUpdate(table: string, before: DataRecord, after: DataRecord, names: AuditNames): string {
  const name = subject(table, after, names);
  if (table === 'players' && !sameValue(before.deleted_at, after.deleted_at)) {
    return after.deleted_at ? `${name} を削除` : `${name} の削除を取り消し`;
  }
  if (table === 'matches' && !before.winner_id && after.winner_id) {
    const diff = after.card_diff !== null && after.card_diff !== undefined ? `・${String(after.card_diff)}枚差` : '';
    return `${name} の結果を記録（${playerName(names, after.winner_id)} の勝ち${diff}）`;
  }
  return describeFieldChanges(table, before, after, names) ?? `${name} を更新`;
}

/**
 * 値の変わった列を「○○ の級を B級→A級」の形の文にする（変わった列が無ければ null）。
 * 休みは呼び名（「… の休み（山田）」）に選手名を含むため，「… の休みを 山田→佐藤 に変更」の形にする。
 */
function describeFieldChanges(
  table: string,
  before: DataRecord,
  after: DataRecord,
  names: AuditNames,
): string | null {
  const diffs = diffFields(table, before, after, names);
  if (diffs.length === 0) return null;
  if (table === 'match_rests') {
    const player = diffs.find((d) => d.field === 'player_id');
    const others = diffs.filter((d) => d.field !== 'player_id');
    const parts = [
      ...(player ? [`休みを ${player.before}→${player.after} に変更`] : []),
      ...(others.length > 0 ? [`休みの${joinDiffs(others)}`] : []),
    ];
    return `${matchSlot(before)} の${parts.join('、')}`;
  }
  if (table === 'organizations' && diffs.length === 1 && diffs[0].field === 'grade_template_id') {
    return `使用する区分テンプレートを ${diffs[0].before}→${diffs[0].after} に変更`;
  }
  if (table === 'organizations' && diffs.length === 1 && diffs[0].field === 'sort_order') {
    return `並び順を${diffs[0].before}から${diffs[0].after}に変更`;
  }
  return `${subject(table, after, names)} の${joinDiffs(diffs)}`;
}

/**
 * 変更履歴の 1 行が復元の対象になりうるか。
 * organizations は区分テンプレートの選択（grade_template_id）が変わった行だけが対象。
 */
export function isRestorableChange(change: AuditChange): boolean {
  if (RESTORABLE_AUDIT_TABLES.includes(change.tableName as AuditTable)) return true;
  if (change.tableName !== 'organizations') return false;
  return ORG_RESTORABLE_FIELDS.some((f) => !sameValue(change.oldData?.[f], change.newData?.[f]));
}

/** 変更履歴の 1 行を人が読める文にする */
export function describeChange(change: AuditChange, names: AuditNames): string {
  const { tableName: table, oldData, newData } = change;
  if (change.action === 'INSERT' && newData) {
    switch (table) {
      case 'players':
        return `${subject(table, newData, names)} を登録`;
      case 'match_rests':
        return `${matchSlot(newData)} の休みに ${playerName(names, newData.player_id)} を設定`;
      case 'memberships':
        return `${subject(table, newData, names)} を追加（${formatValue(table, 'role', newData.role, names)}）`;
      default:
        return `${subject(table, newData, names)} を追加`;
    }
  }
  if (change.action === 'DELETE' && oldData) {
    switch (table) {
      case 'players':
        return `${subject(table, oldData, names)} を完全に削除`;
      case 'match_rests':
      case 'team_matches':
        // 画面の操作名（休みを解除・団体戦を解除）に合わせる
        return `${subject(table, oldData, names)} を解除`;
      case 'memberships':
        return `${subject(table, oldData, names)} をかるた会から外す`;
      default:
        return `${subject(table, oldData, names)} を削除`;
    }
  }
  if (change.action === 'UPDATE' && oldData && newData) {
    return describeUpdate(table, oldData, newData, names);
  }
  return `${tableLabel(table)} を変更`;
}

/** 操作者の表示名（操作者なしは「システム」，退会等で引けない利用者は「退会済みユーザー」） */
export function actorLabel(operation: Pick<AuditOperation, 'userId' | 'actorType'>, names: AuditNames): string {
  if (operation.userId) return names.users[operation.userId] ?? '退会済みユーザー';
  return operation.actorType === 'user' ? '退会済みユーザー' : 'システム';
}

/** 復元プレビューの 1 行を「何がどう変わるか」の文にする */
export function describeRestoreItem(item: RestoreItem, names: AuditNames): string {
  const { tableName: table, current, target } = item;
  const data = target ?? current;
  if (!data) return `${tableLabel(table)}（既に存在しません）`;
  if (table === 'organizations' && current && target) {
    const field = ORG_RESTORABLE_FIELDS[0];
    const before = formatValue(table, field, current[field], names);
    const after = formatValue(table, field, target[field], names);
    return before === after
      ? '使用する区分テンプレート（変更なし）'
      : `使用する区分テンプレートを ${after} に戻す（現在: ${before}）`;
  }
  const name = subject(table, data, names);
  switch (item.kind) {
    case 'insert':
      return `${name} を元に戻す（再作成）`;
    case 'delete':
      return table === 'team_matches' ? `${name} を解除` : `${name} を削除`;
    case 'update': {
      if (current && target) {
        return describeFieldChanges(table, current, target, names) ?? `${name}（変更なし）`;
      }
      return name;
    }
    default:
      return name;
  }
}

/** 復元プレビューの状態の表示名 */
export const RESTORE_STATUS_LABELS: Record<RestoreItem['status'], string> = {
  ok: '戻す',
  conflict: '競合（後から別の変更あり）',
  noop: '変更なし（既に元の状態）',
  forbidden: '対象外（別のかるた会の行）',
  excluded: '対象外（元に戻せない変更）',
  error: '戻せません',
};

/** 戻せない理由（DB の制約違反の種類）の説明 */
export const RESTORE_REASON_LABELS: Record<string, string> = {
  unique_violation: '同じ枠に別のデータがあります（例: 同じ試合の休みが既に設定されている）',
  foreign_key_violation: '参照している選手・区分が無い、または他のデータから参照されています',
  not_null_violation: '必須の値がありません',
  check_violation: '値が条件を満たしません',
  failed: '戻す処理に失敗しました',
  changed_after_operation: 'この操作の後に別の変更があります',
  not_restorable_table: 'メンバーの変更・出欠は元に戻せません',
  org_settings_not_restorable: 'かるた会の名前・ソート順の変更は元に戻せません（区分テンプレートの選択だけ戻せます）',
  org_other_settings_kept: 'ソート順などの設定は今のまま残ります（区分テンプレートの選択だけ戻します）',
};

/**
 * 1 つの行だけの履歴を表示するときの見出し（例: 「山田さん」「2026/12/16 第3試合 山田 vs 佐藤」）．
 * 最新の変更の値から作る（削除済みでも名前が出るよう，変更前の値も使う）．履歴が無ければ null
 */
export function recordTitle(table: string, operations: AuditOperation[], names: AuditNames): string | null {
  const latest = operations[0]?.changes[operations[0].changes.length - 1];
  const data = latest?.newData ?? latest?.oldData;
  if (!data) return null;
  // 一覧のカードの要約と同じ呼び方にする（選手は「山田さん」）
  return table === 'players' ? `${String(data.name ?? UNKNOWN)}さん` : subject(table, data, names);
}

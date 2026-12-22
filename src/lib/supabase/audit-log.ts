import type { SupabaseClient } from '@supabase/supabase-js';

import { ATTENDANCE_SOURCE } from '@/constants/attendance';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Database } from '@/types/database';
import { isUuid } from '@/utils/uuid';

/** 変更履歴の 1 行（API の応答で使う形） */
export type AuditChange = {
  seq: number;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  tableName: string;
  recordId: string;
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  createdAt: string;
};

/** 変更履歴の 1 操作（同じ操作者・同じ操作 ID の変更をまとめたもの．API の応答で使う形） */
export type AuditOperation = {
  operationId: string;
  userId: string | null;
  actorType: string;
  lastSeq: number;
  startedAt: string;
  changeCount: number;
  tables: string[];
  restoreOf: Record<string, unknown> | null;
  changes: AuditChange[];
  /**
   * 元に戻す操作（restoreOf.mode = 'operation'）が戻した元の操作（要約の表示用）．
   * 元の操作のログが保存期間を過ぎて消えている等で引けない場合は null
   */
  restoredOperation?: AuditOperation | null;
};

/** audit_logs から直接読むときの列（操作単位にまとめるのに必要なもの） */
export const AUDIT_LOG_COLUMNS =
  'seq, action, table_name, record_id, old_data, new_data, created_at, operation_id, user_id, actor_type, restore_of';

/** AUDIT_LOG_COLUMNS で読んだ行 */
type AuditLogRow = {
  seq: number;
  action: string;
  table_name: string;
  record_id: string;
  old_data: unknown;
  new_data: unknown;
  created_at: string;
  operation_id: string;
  user_id: string | null;
  actor_type: string;
  restore_of: unknown;
};

/** jsonb で受け取った変更 1 行（list_audit_operations の changes の要素等）を AuditChange にする */
export function toAuditChange(raw: unknown): AuditChange {
  const c = asDataRecord(raw) ?? {};
  return {
    seq: Number(c.seq),
    action: c.action as AuditChange['action'],
    tableName: String(c.table_name),
    recordId: String(c.record_id),
    oldData: asDataRecord(c.old_data),
    newData: asDataRecord(c.new_data),
    createdAt: String(c.created_at),
  };
}

/**
 * audit_logs の行（新しい順）を操作単位にまとめる（新しい操作が先）．
 * 操作 ID は利用者が付けられる値のため，操作者が違えば同じ ID でも別の操作として扱う．
 */
export function groupLogRows(rows: AuditLogRow[]): AuditOperation[] {
  const groups = new Map<string, AuditOperation>();
  for (const row of rows) {
    const key = `${row.operation_id}:${row.user_id ?? ''}`;
    let op = groups.get(key);
    if (!op) {
      op = {
        operationId: row.operation_id,
        userId: row.user_id,
        actorType: row.actor_type,
        lastSeq: row.seq,
        startedAt: row.created_at,
        changeCount: 0,
        tables: [],
        restoreOf: null,
        changes: [],
      };
      groups.set(key, op);
    }
    op.changeCount += 1;
    op.lastSeq = Math.max(op.lastSeq, row.seq);
    if (row.created_at < op.startedAt) op.startedAt = row.created_at;
    if (!op.tables.includes(row.table_name)) op.tables.push(row.table_name);
    op.restoreOf ??= asDataRecord(row.restore_of);
    op.changes.push(toAuditChange(row));
  }
  const operations = [...groups.values()];
  operations.forEach((op) => op.changes.sort((a, b) => a.seq - b.seq));
  return operations.sort((a, b) => b.lastSeq - a.lastSeq);
}

/** 元の操作を読むときの行数の上限（要約に使うだけなので全件は要らない） */
const RESTORED_OPERATION_ROW_LIMIT = 1000;

/**
 * 元に戻す操作に，戻した元の操作（restoredOperation）を付ける（「山田さんの『対戦を 2 件作成』を元に戻しました」の表示用）．
 * 元の操作はまとめて 1 回で読む．操作 ID は詐称できるため，restore_of の user_id とも一致する行に限る．
 */
export async function attachRestoredOperations(
  supabase: SupabaseClient<Database>,
  orgId: string,
  operations: AuditOperation[],
): Promise<void> {
  const targets = operations.filter(
    (op) => op.restoreOf?.mode === 'operation' && isUuid(op.restoreOf.operation_id),
  );
  if (targets.length === 0) return;
  const operationIds = [...new Set(targets.map((op) => op.restoreOf!.operation_id as string))];
  const { data } = await supabase
    .from('audit_logs')
    .select(AUDIT_LOG_COLUMNS)
    .eq('org_id', orgId)
    .in('operation_id', operationIds)
    .order('seq', { ascending: false })
    .limit(RESTORED_OPERATION_ROW_LIMIT);
  const restored = groupLogRows(data ?? []);
  for (const op of targets) {
    const userId = typeof op.restoreOf!.user_id === 'string' ? op.restoreOf!.user_id : null;
    op.restoredOperation =
      restored.find((r) => r.operationId === op.restoreOf!.operation_id && r.userId === userId) ?? null;
  }
}

/** 操作の一覧から，名前を解決したい行と利用者 ID を集める（戻した元の操作も含める） */
export function operationNameSources(operations: AuditOperation[]): {
  sources: AuditNameSource[];
  userIds: Array<string | null>;
} {
  const all = operations.flatMap((op) => (op.restoredOperation ? [op, op.restoredOperation] : [op]));
  return {
    sources: all.flatMap((op) =>
      op.changes.map((c) => ({ tableName: c.tableName, records: [c.oldData, c.newData] })),
    ),
    userIds: all.map((op) => op.userId),
  };
}

/** 変更履歴・復元プレビューの表示に使う，ID → 名前の対応 */
export type AuditNames = {
  players: Record<string, string>;
  gradeOptions: Record<string, string>;
  gradeTemplates: Record<string, string>;
  /** 利用者 ID → 表示名（Google の表示名，無ければメールアドレス） */
  users: Record<string, string>;
  /**
   * 出欠表 ID → 取り込み元（chouseisan / app）．候補の行は取り込み元を持たないため，要約の書き分けに使う．
   * 候補の変更があるときだけ付く（引けなかった出欠表は含めない）
   */
  attendanceSheetSources?: Record<string, string>;
};

/** 名前の解決に使う行の値（変更前・変更後・現在・戻す先のいずれか） */
type DataRecord = Record<string, unknown> | null | undefined;

/** 名前を解決したい行（テーブル名と，その行の値の一覧） */
export type AuditNameSource = { tableName: string; records: DataRecord[] };

/** jsonb の値がオブジェクトなら Record として返す（配列・スカラーは null） */
export function asDataRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function addId(set: Set<string>, value: unknown) {
  if (isUuid(value)) set.add(value);
}

function stringField(record: DataRecord, key: string): string | null {
  const value = record?.[key];
  return typeof value === 'string' ? value : null;
}

/** 名前の列（選手は name，区分は label，テンプレートは name）を持つテーブルと，その列 */
const NAME_COLUMNS = {
  players: 'name',
  grade_options: 'label',
  grade_templates: 'name',
} as const;

type NamedTable = keyof typeof NAME_COLUMNS;

/**
 * 変更履歴に出てくる選手・区分・テンプレート・利用者の ID を名前に解決する。
 *
 * 削除済み（物理削除を含む）でも名前が出るよう，(1) 渡された行の値，(2) 現在のテーブル，
 * (3) 変更履歴に残る過去の値 の順に探す。いずれもこの会（orgId）の行に限る。
 * 利用者は auth のユーザー情報から表示名を引く（service role が必要なため admin client を使う）。
 */
export async function resolveAuditNames(
  supabase: SupabaseClient<Database>,
  orgId: string,
  sources: AuditNameSource[],
  userIds: Array<string | null>,
): Promise<AuditNames> {
  const ids: Record<NamedTable, Set<string>> = {
    players: new Set(),
    grade_options: new Set(),
    grade_templates: new Set(),
  };
  const names: Record<NamedTable, Record<string, string>> = {
    players: {},
    grade_options: {},
    grade_templates: {},
  };
  const users = new Set<string>();
  const choiceSheetIds = new Set<string>();
  userIds.forEach((id) => addId(users, id));

  for (const { tableName, records } of sources) {
    for (const record of records) {
      if (!record) continue;
      if (tableName in NAME_COLUMNS) {
        const table = tableName as NamedTable;
        const id = stringField(record, 'id');
        const name = stringField(record, NAME_COLUMNS[table]);
        if (id && name !== null) names[table][id] = name;
        addId(ids[table], id);
      }
      switch (tableName) {
        case 'players':
          addId(ids.grade_options, record.grade_option_id);
          break;
        case 'matches':
          addId(ids.players, record.player1_id);
          addId(ids.players, record.player2_id);
          addId(ids.players, record.winner_id);
          break;
        case 'match_rests':
          addId(ids.players, record.player_id);
          break;
        case 'grade_options':
          addId(ids.grade_templates, record.template_id);
          break;
        case 'organizations':
          addId(ids.grade_templates, record.grade_template_id);
          break;
        case 'memberships':
          addId(users, record.user_id);
          break;
        case 'attendance_choices':
          addId(choiceSheetIds, record.sheet_id);
          break;
      }
    }
  }

  // (2) 現在のテーブルから（変更履歴の値より新しい名前を優先する）
  const missing = (table: NamedTable) => [...ids[table]];
  const [players, gradeOptions, gradeTemplates] = await Promise.all([
    missing('players').length
      ? supabase.from('players').select('id, name').eq('org_id', orgId).in('id', missing('players'))
      : null,
    missing('grade_options').length
      ? supabase
          .from('grade_options')
          .select('id, label')
          .eq('org_id', orgId)
          .in('id', missing('grade_options'))
      : null,
    missing('grade_templates').length
      ? supabase
          .from('grade_templates')
          .select('id, name')
          .eq('org_id', orgId)
          .in('id', missing('grade_templates'))
      : null,
  ]);
  players?.data?.forEach((p) => (names.players[p.id] = p.name));
  gradeOptions?.data?.forEach((o) => (names.grade_options[o.id] = o.label));
  gradeTemplates?.data?.forEach((t) => (names.grade_templates[t.id] = t.name));

  // (3) 物理削除された行は変更履歴の過去の値から（新しいログを優先）
  const unresolved = (Object.keys(NAME_COLUMNS) as NamedTable[]).flatMap((table) =>
    [...ids[table]].filter((id) => !(id in names[table])).map((id) => ({ table, id })),
  );
  if (unresolved.length > 0) {
    const { data: logs } = await supabase
      .from('audit_logs')
      .select('table_name, record_id, old_data, new_data')
      .eq('org_id', orgId)
      .in('table_name', [...new Set(unresolved.map((u) => u.table))])
      .in('record_id', [...new Set(unresolved.map((u) => u.id))])
      .order('seq', { ascending: false });
    for (const log of logs ?? []) {
      const table = log.table_name as NamedTable;
      if (!(table in NAME_COLUMNS) || log.record_id in names[table]) continue;
      const data = asDataRecord(log.new_data) ?? asDataRecord(log.old_data);
      const name = stringField(data, NAME_COLUMNS[table]);
      if (name !== null) names[table][log.record_id] = name;
    }
  }

  return {
    players: names.players,
    gradeOptions: names.grade_options,
    gradeTemplates: names.grade_templates,
    users: await resolveUserNames([...users]),
    ...(choiceSheetIds.size > 0 && {
      attendanceSheetSources: await resolveAttendanceSheetSources(supabase, orgId, [...choiceSheetIds]),
    }),
  };
}

/**
 * 出欠表 ID → 取り込み元を引く．削除された出欠表は変更履歴に残る値から引く（どちらにも無ければ含めない）
 */
async function resolveAttendanceSheetSources(
  supabase: SupabaseClient<Database>,
  orgId: string,
  sheetIds: string[],
): Promise<Record<string, string>> {
  const sources: Record<string, string> = {};
  const { data: sheets } = await supabase
    .from('attendance_sheets')
    .select('id, source')
    .eq('org_id', orgId)
    .in('id', sheetIds);
  sheets?.forEach((s) => (sources[s.id] = s.source));

  const missing = sheetIds.filter((id) => !(id in sources));
  if (missing.length === 0) return sources;
  const { data: logs } = await supabase
    .from('audit_logs')
    .select('record_id, old_data, new_data')
    .eq('org_id', orgId)
    .eq('table_name', 'attendance_sheets')
    .in('record_id', missing)
    .order('seq', { ascending: false });
  for (const log of logs ?? []) {
    const sheet = asDataRecord(log.new_data) ?? asDataRecord(log.old_data);
    if (!sheet || log.record_id in sources) continue;
    // source の列を足す前の記録には値が無い（その頃の出欠表はすべて調整さん）
    sources[log.record_id] = stringField(sheet, 'source') ?? ATTENDANCE_SOURCE.CHOUSEISAN;
  }
  return sources;
}

/** auth のユーザー情報から表示名を引く（見つからない利用者は含めない） */
export async function resolveUserNames(userIds: string[]): Promise<Record<string, string>> {
  if (userIds.length === 0) return {};
  const admin = createAdminClient();
  const entries = await Promise.all(
    userIds.map(async (id) => {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error || !data?.user) return null;
      const meta = data.user.user_metadata ?? {};
      const displayName =
        (typeof meta.full_name === 'string' && meta.full_name) ||
        (typeof meta.name === 'string' && meta.name) ||
        data.user.email ||
        '';
      return displayName ? ([id, displayName] as const) : null;
    }),
  );
  return Object.fromEntries(entries.filter((e): e is readonly [string, string] => e !== null));
}

/** 復元の指定（操作を選んで戻す／日時を指定して戻す） */
export type RestoreTarget =
  | { mode: 'operation'; operationId: string; userId: string | null }
  | { mode: 'since'; since: string };

/**
 * リクエスト本文から復元の指定を取り出す。形が不正なら null。
 * since は ISO 8601 の日時（タイムゾーン付き）として解釈できるものに限る。
 */
export function parseRestoreTarget(body: unknown): RestoreTarget | null {
  const record = asDataRecord(body);
  if (!record) return null;
  if (record.mode === 'operation') {
    const userId = record.userId ?? null;
    if (!isUuid(record.operationId) || (userId !== null && !isUuid(userId))) return null;
    return { mode: 'operation', operationId: record.operationId, userId };
  }
  if (record.mode === 'since') {
    if (typeof record.since !== 'string' || Number.isNaN(Date.parse(record.since))) return null;
    return { mode: 'since', since: new Date(record.since).toISOString() };
  }
  return null;
}

/** restore_audit_changes の引数（対象かるた会・復元の指定）を組み立てる */
export function restoreRpcArgs(orgId: string, target: RestoreTarget) {
  return target.mode === 'operation'
    ? {
        p_org_id: orgId,
        p_mode: 'operation',
        p_operation_id: target.operationId,
        p_operation_user_id: target.userId,
      }
    : { p_org_id: orgId, p_mode: 'since', p_since: target.since };
}

/** 復元プレビュー・実行結果の 1 行 */
export type RestoreItem = {
  tableName: string;
  recordId: string;
  kind: 'insert' | 'update' | 'delete' | 'none' | null;
  status: 'ok' | 'conflict' | 'noop' | 'forbidden' | 'excluded' | 'error';
  reason: string | null;
  current: Record<string, unknown> | null;
  target: Record<string, unknown> | null;
};

/** restore_audit_changes の戻り値（jsonb）を API の応答の形にする */
export function toRestoreResult(value: unknown): {
  maxSeq: number;
  appliedCount: number;
  items: RestoreItem[];
} {
  const record = asDataRecord(value) ?? {};
  const items = Array.isArray(record.items) ? record.items : [];
  return {
    maxSeq: typeof record.max_seq === 'number' ? record.max_seq : 0,
    appliedCount: typeof record.applied_count === 'number' ? record.applied_count : 0,
    items: items.map((raw) => {
      const item = asDataRecord(raw) ?? {};
      return {
        tableName: String(item.table_name ?? ''),
        recordId: String(item.record_id ?? ''),
        kind: (item.kind ?? null) as RestoreItem['kind'],
        status: item.status as RestoreItem['status'],
        reason: typeof item.reason === 'string' ? item.reason : null,
        current: asDataRecord(item.current),
        target: asDataRecord(item.target),
      };
    }),
  };
}

/** 復元プレビュー・実行結果の名前を解決する */
export function restoreNameSources(items: RestoreItem[]): AuditNameSource[] {
  return items.map((item) => ({ tableName: item.tableName, records: [item.current, item.target] }));
}

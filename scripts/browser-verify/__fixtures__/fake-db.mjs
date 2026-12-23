// verify-run.mjs・session.mjs・cleanup.mjs のテスト用の，メモリ上の偽 Supabase（実際の DB には接続しない）．
// 条件で行を絞り込み，外部キー（参照されている行は消せない・CASCADE）も supabase/migrations に合わせて再現する．
// 呼び出しの引数ではなく，操作の後に「残った行」を見て確かめるために使う．
import { randomUUID } from 'node:crypto';

/** 消すと参照元の行もいっしょに消える参照（表・列・参照先） */
const CASCADES = [
  ['memberships', 'org_id', 'organizations'],
  ['audit_logs', 'org_id', 'organizations'],
  ['match_drafts', 'org_id', 'organizations'],
  ['grade_options', 'template_id', 'grade_templates'],
  ['attendance_responses', 'sheet_id', 'attendance_sheets'],
  ['users', 'id', 'auth_users'],
  ['memberships', 'user_id', 'auth_users'],
];

/** 参照元の行が残っていると消せない参照（表・列・参照先） */
const RESTRICTS = [
  ...[
    'players',
    'matches',
    'match_rests',
    'team_matches',
    'attendance_sheets',
    'invitations',
    'grade_templates',
  ].map((table) => [table, 'org_id', 'organizations']),
  ['organizations', 'grade_template_id', 'grade_templates'],
  ['matches', 'player1_id', 'players'],
  ['matches', 'team_match_id', 'team_matches'],
  ['match_rests', 'player_id', 'players'],
  ['players', 'updated_by', 'auth_users'],
  ['matches', 'updated_by', 'auth_users'],
  ['invitations', 'invited_by', 'auth_users'],
];

export const SEED_ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/**
 * 偽の DB の中身．
 * - tables: 表ごとの行（auth.users は auth_users）
 * - ops: 受け取った操作（表と種類）の記録
 * - failures: { table, op, times } に当たる操作を times 回失敗させる
 * - looseSearch: like の絞り込みを無視して全行を返す（検索が余分な行を返す場合の再現）
 * - autojoin: ユーザーの作成時に，テストかるた会へ所属させる（ローカルの dev_autojoin トリガーの再現）
 */
export function createDb(overrides = {}) {
  return { tables: {}, ops: [], failures: [], looseSearch: false, autojoin: false, ...overrides };
}

const rowsOf = (db, table) => (db.tables[table] ??= []);

export function addRow(db, table, row) {
  const added = { id: randomUUID(), ...row };
  rowsOf(db, table).push(added);
  return added;
}

/** 行をまとめて消す．参照が残るなら何も消さずに例外にする */
function deleteRows(db, table, rows) {
  const before = structuredClone(db.tables);
  const remove = (from, targets) => {
    const ids = new Set(targets.map((r) => r.id));
    db.tables[from] = rowsOf(db, from).filter((r) => !targets.includes(r));
    for (const [child, column, parent] of CASCADES) {
      if (parent !== from) continue;
      const children = rowsOf(db, child).filter((r) => ids.has(r[column]));
      if (children.length) remove(child, children);
    }
    for (const [child, column, parent] of RESTRICTS) {
      if (parent === from && rowsOf(db, child).some((r) => ids.has(r[column]))) {
        throw new Error(`violates foreign key constraint: ${child}.${column} -> ${from}`);
      }
    }
  };
  try {
    remove(table, rows);
  } catch (err) {
    db.tables = before;
    throw err;
  }
}

/** 失敗させる指定があれば例外にする */
function record(db, table, op) {
  db.ops.push({ table, op });
  const failure = db.failures.find((f) => f.table === table && f.op === op && f.times > 0);
  if (!failure) return;
  failure.times -= 1;
  throw new Error(`fake failure: ${op} ${table}`);
}

const likeToRegExp = (pattern) =>
  new RegExp(
    `^${pattern
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/%/g, '.*')
      .replace(/_/g, '.')}$`,
    's',
  );

class Query {
  constructor(db, table, onChange) {
    Object.assign(this, { db, table, onChange, op: 'select', filters: [], values: null });
  }
  select() {
    return this;
  }
  insert(values) {
    return Object.assign(this, { op: 'insert', values: [values].flat() });
  }
  upsert(values, { onConflict = 'id' } = {}) {
    return Object.assign(this, {
      op: 'upsert',
      values: [values].flat(),
      keys: onConflict.split(','),
    });
  }
  update(values) {
    return Object.assign(this, { op: 'update', values });
  }
  delete() {
    return Object.assign(this, { op: 'delete' });
  }
  where(filter) {
    this.filters.push(filter);
    return this;
  }
  eq(column, value) {
    return this.where((r) => r[column] === value);
  }
  in(column, values) {
    return this.where((r) => values.includes(r[column]));
  }
  like(column, pattern) {
    const regExp = likeToRegExp(pattern);
    return this.db.looseSearch ? this : this.where((r) => regExp.test(r[column]));
  }
  order(column) {
    this.orderBy = column;
    return this;
  }
  limit(count) {
    this.max = count;
    return this;
  }
  single() {
    this.one = true;
    return this;
  }

  run() {
    const { db, table, op } = this;
    record(db, table, op);
    let rows;
    if (op === 'insert') {
      rows = this.values.map((v) => addRow(db, table, v));
    } else if (op === 'upsert') {
      rows = this.values.map((v) => {
        const found = rowsOf(db, table).find((r) => this.keys.every((k) => r[k] === v[k]));
        return found ? Object.assign(found, v) : addRow(db, table, v);
      });
    } else {
      rows = rowsOf(db, table).filter((r) => this.filters.every((f) => f(r)));
      if (op === 'update') rows.forEach((r) => Object.assign(r, this.values));
      if (op === 'delete') deleteRows(db, table, rows);
    }
    rows = structuredClone(rows);
    if (this.orderBy) rows.sort((a, b) => (a[this.orderBy] < b[this.orderBy] ? -1 : 1));
    if (this.max !== undefined) rows = rows.slice(0, this.max);
    if (this.one && rows.length !== 1) throw new Error(`single: ${rows.length} rows`);
    return this.one ? rows[0] : rows;
  }

  then(resolve, reject) {
    return attempt(() => this.run(), this.onChange).then(resolve, reject);
  }
}

/** supabase-js と同じく，失敗は例外ではなく error で返す */
async function attempt(fn, onChange) {
  try {
    return { data: fn(), error: null };
  } catch (err) {
    return { data: null, error: { message: err.message } };
  } finally {
    onChange();
  }
}

/** createClient() の戻り値の代わり．onChange は操作のたびに呼ばれる */
export function createFakeClient(db, onChange = () => {}) {
  const authCall = (op, fn) =>
    attempt(() => {
      record(db, 'auth_users', op);
      return fn();
    }, onChange);
  return {
    from: (table) => new Query(db, table, onChange),
    auth: {
      admin: {
        listUsers: ({ page = 1, perPage = 50 } = {}) =>
          authCall('select', () => ({
            users: structuredClone(
              rowsOf(db, 'auth_users').slice((page - 1) * perPage, page * perPage),
            ),
          })),
        createUser: ({ email }) =>
          authCall('insert', () => {
            if (rowsOf(db, 'auth_users').some((u) => u.email === email)) {
              throw new Error('already registered');
            }
            const user = addRow(db, 'auth_users', { email });
            if (db.autojoin) addMembership(db, user.id, SEED_ORG_ID);
            return { user };
          }),
        generateLink: ({ email }) =>
          authCall('link', () => ({
            user: rowsOf(db, 'auth_users').find((u) => u.email === email),
            properties: { hashed_token: 'dummy-token' },
          })),
        deleteUser: (id) =>
          authCall('delete', () => {
            const users = rowsOf(db, 'auth_users').filter((u) => u.id === id);
            if (!users.length) throw new Error('User not found');
            deleteRows(db, 'auth_users', users);
            return { user: null };
          }),
      },
    },
  };
}

// ── テストデータ ──

/** 所属と，トリガーが書く変更履歴 */
export function addMembership(db, userId, orgId) {
  const membership = addRow(db, 'memberships', { user_id: userId, org_id: orgId, role: 'editor' });
  addRow(db, 'audit_logs', {
    org_id: orgId,
    table_name: 'memberships',
    record_id: membership.id,
  });
}

/** 検証用ユーザー等のアカウント */
export function addUser(db, email) {
  const user = addRow(db, 'auth_users', { email });
  addRow(db, 'users', { id: user.id });
  return user;
}

/** 従属データが一通り入ったかるた会．userId は選手・対戦・招待を書いた人 */
export function addOrg(db, name, userId, id = randomUUID()) {
  const org = addRow(db, 'organizations', { id, name });
  const template = addRow(db, 'grade_templates', { org_id: id, name });
  addRow(db, 'grade_options', { template_id: template.id, label: '大学生', sort_order: 1 });
  org.grade_template_id = template.id;
  const player = addRow(db, 'players', { org_id: id, name: 'verify-1', updated_by: userId });
  const team = addRow(db, 'team_matches', { org_id: id });
  addRow(db, 'matches', {
    org_id: id,
    player1_id: player.id,
    team_match_id: team.id,
    updated_by: userId,
  });
  addRow(db, 'match_rests', { org_id: id, player_id: player.id });
  const sheet = addRow(db, 'attendance_sheets', { org_id: id });
  addRow(db, 'attendance_responses', { sheet_id: sheet.id });
  addRow(db, 'match_drafts', { org_id: id });
  addRow(db, 'audit_logs', { org_id: id, table_name: 'players', record_id: player.id });
  addRow(db, 'invitations', { org_id: id, invited_by: userId });
  addMembership(db, userId, id);
  return org;
}

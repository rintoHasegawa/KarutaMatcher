import { vi } from 'vitest';

/**
 * Supabase クエリビルダのモックヘルパ。
 *
 * route ハンドラ内の `supabase.from(table).select().eq()...` のような
 * メソッドチェーンを再現する。各チェーンは await すると `{ data, error }`
 * を返す（thenable）。`.single()` / `.maybeSingle()` などの終端メソッドも
 * 同じ結果を返す。
 *
 * 1 つの route が同じテーブルに対して複数回 `from()` を呼ぶため、
 * テーブルごとに結果をキュー（呼び出し順）で渡せるようにしている。
 * キューが尽きた場合は `defaultResult` を返す。
 */

export type QueryResult = {
  data?: unknown;
  error?: { message: string } | null;
};

type TableResults = Record<string, QueryResult[]>;

const PASSTHROUGH_METHODS = [
  'select',
  'insert',
  'update',
  'delete',
  'upsert',
  'eq',
  'neq',
  'is',
  'in',
  'or',
  'order',
  'limit',
  'gte',
  'lte',
  'gt',
  'lt',
  'range',
  'not',
  'ilike',
  'filter',
  'contains',
] as const;

const TERMINAL_METHODS = ['single', 'maybeSingle'] as const;

type CreateMockOptions = {
  /** テーブル名 -> 結果キュー（from 呼び出し順に消費される） */
  tables?: TableResults;
  /** キューが空、またはテーブル指定がない場合のデフォルト結果 */
  defaultResult?: QueryResult;
};

/**
 * テーブルごとに記録される 1 回の `from()` 呼び出し分のメソッド呼び出し履歴。
 * key はメソッド名（'insert' 等）、value は呼び出しごとの引数配列。
 */
export type CallLog = Record<string, unknown[][]>;

/**
 * 指定テーブルに対する次の結果を返すクエリビルダを生成する。
 * 返り値はチェーン可能かつ thenable。
 *
 * @param onCall - 各メソッドが呼ばれたときに (method, args) を記録するコールバック
 */
function createQueryBuilder(
  result: QueryResult,
  onCall?: (method: string, args: unknown[]) => void,
) {
  const resolved = {
    data: result.data ?? null,
    error: result.error ?? null,
  };

  const builder: Record<string, unknown> = {};

  for (const method of PASSTHROUGH_METHODS) {
    builder[method] = vi.fn((...args: unknown[]) => {
      onCall?.(method, args);
      return builder;
    });
  }

  for (const method of TERMINAL_METHODS) {
    builder[method] = vi.fn((...args: unknown[]) => {
      onCall?.(method, args);
      return Promise.resolve(resolved);
    });
  }

  // await されたときに { data, error } を返す（thenable）
  builder.then = (
    onfulfilled?: (value: typeof resolved) => unknown,
    onrejected?: (reason: unknown) => unknown,
  ) => Promise.resolve(resolved).then(onfulfilled, onrejected);

  return builder;
}

/** モック Supabase クライアント本体 */
export type MockSupabaseClient = {
  from: ReturnType<typeof vi.fn>;
  /**
   * テーブルごとのメソッド呼び出し履歴。
   * `calls['matches'].insert[0][0]` で 1 回目の insert の第 1 引数（挿入ペイロード）を参照できる。
   * 同じテーブルに複数回 `from()` した場合、呼び出しは時系列でマージされる。
   */
  calls: Record<string, CallLog>;
  auth: {
    getUser: ReturnType<typeof vi.fn>;
    admin: {
      createUser: ReturnType<typeof vi.fn>;
      deleteUser: ReturnType<typeof vi.fn>;
      generateLink: ReturnType<typeof vi.fn>;
      inviteUserByEmail: ReturnType<typeof vi.fn>;
      listUsers: ReturnType<typeof vi.fn>;
    };
  };
};

/**
 * モック Supabase クライアントを生成する。
 *
 * @example
 * const supabase = createMockSupabaseClient({
 *   tables: { players: [{ data: [{ id: 'p1' }] }] },
 * });
 */
export function createMockSupabaseClient(
  options: CreateMockOptions = {},
): MockSupabaseClient {
  const { tables = {}, defaultResult = { data: null, error: null } } = options;

  // テーブルごとの消費インデックス
  const cursors: Record<string, number> = {};

  // テーブルごとのメソッド呼び出し履歴
  const calls: Record<string, CallLog> = {};

  const from = vi.fn((table: string) => {
    const queue = tables[table];
    let result: QueryResult;
    if (queue && queue.length > 0) {
      const idx = cursors[table] ?? 0;
      result = idx < queue.length ? queue[idx] : queue[queue.length - 1];
      cursors[table] = idx + 1;
    } else {
      result = defaultResult;
    }

    const tableLog = (calls[table] ??= {});
    return createQueryBuilder(result, (method, args) => {
      (tableLog[method] ??= []).push(args);
    });
  });

  return {
    from,
    calls,
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
      admin: {
        createUser: vi.fn(),
        deleteUser: vi.fn().mockResolvedValue({ data: null, error: null }),
        generateLink: vi.fn().mockResolvedValue({ data: null, error: null }),
        inviteUserByEmail: vi.fn(),
        listUsers: vi.fn().mockResolvedValue({ data: { users: [] }, error: null }),
      },
    },
  };
}

export type AuthUser = { id: string; orgId: string; role: string };

/**
 * route テスト用の認証ユーザーを生成する。
 * 既定は editor 権限。権限を変えたいときは `role` だけ上書きする。
 */
export function createAuthUser(overrides?: Partial<AuthUser>): AuthUser {
  return { id: 'user-1', orgId: 'org-1', role: 'editor', ...overrides };
}

/**
 * `auth.getUser()` が指定ユーザーを返すようモックを書き換える。
 *
 * org_id / role を解決する `users` テーブル参照は別途キューに積む必要がある
 * （`createAuthedMockClient` がまとめて面倒を見る）。
 */
function withAuthenticatedUser(
  client: MockSupabaseClient,
  user: AuthUser,
): void {
  client.auth.getUser.mockResolvedValue({
    data: { user: { id: user.id } },
    error: null,
  });
}

/**
 * 認証フロー（getSession）込みでモッククライアントを生成するヘルパ。
 * `users` テーブルの先頭に org_id / role を返すレコードを差し込む。
 */
export function createAuthedMockClient(
  user: AuthUser,
  options: CreateMockOptions = {},
): MockSupabaseClient {
  const tables: TableResults = { ...(options.tables ?? {}) };
  const usersQueue = tables.users ? [...tables.users] : [];
  // getSession の users 参照を先頭に差し込む
  usersQueue.unshift({
    data: { org_id: user.orgId, role: user.role },
    error: null,
  });
  tables.users = usersQueue;

  const client = createMockSupabaseClient({ ...options, tables });
  withAuthenticatedUser(client, user);
  return client;
}

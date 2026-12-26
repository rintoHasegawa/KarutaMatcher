import { vi } from 'vitest';

import { setActiveOrgHeader } from './active-org';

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

/** テスト用のアクセストークンを作る（署名は検証されない前提）．AI クライアントのトークンは client_id を渡す */
export function createAccessToken(claims: Record<string, unknown> = {}): string {
  const encode = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ role: 'authenticated', ...claims })}.c2ln`;
}

/** `auth.getSession()` の結果（既定は通常のログインのトークン）．ログインしているかは getUser のモックで決める */
export function createSessionResult(accessToken: string = createAccessToken()) {
  return { data: { session: { access_token: accessToken } }, error: null };
}

type CreateMockOptions = {
  /** テーブル名 -> 結果キュー（from 呼び出し順に消費される） */
  tables?: TableResults;
  /** キューが空、またはテーブル指定がない場合のデフォルト結果 */
  defaultResult?: QueryResult;
  /** DB 関数名 -> rpc の結果（指定が無い関数は data・error とも null） */
  rpcs?: Record<string, QueryResult>;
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
  rpc: ReturnType<typeof vi.fn>;
  /**
   * テーブルごとのメソッド呼び出し履歴。
   * `calls['matches'].insert[0][0]` で 1 回目の insert の第 1 引数（挿入ペイロード）を参照できる。
   * 同じテーブルに複数回 `from()` した場合、呼び出しは時系列でマージされる。
   */
  calls: Record<string, CallLog>;
  auth: {
    getSession: ReturnType<typeof vi.fn>;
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
  const { tables = {}, defaultResult = { data: null, error: null }, rpcs = {} } = options;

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

  const rpc = vi.fn(async (name: string) => ({
    data: rpcs[name]?.data ?? null,
    error: rpcs[name]?.error ?? null,
  }));

  return {
    from,
    rpc,
    calls,
    auth: {
      getSession: vi.fn().mockResolvedValue(createSessionResult()),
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

/** rpc 付きのモック Supabase クライアント（service role で DB 関数を呼ぶ処理のテスト用） */
export type MockRpcClient = MockSupabaseClient & { rpc: ReturnType<typeof vi.fn> };

/**
 * rpc 付きのモック Supabase クライアントを生成する。
 *
 * @param rpcResult - rpc が毎回返す結果（省略した項目は null）
 */
export function createMockRpcClient(
  options: CreateMockOptions = {},
  rpcResult: QueryResult = {},
): MockRpcClient {
  const rpc = vi.fn().mockResolvedValue({
    data: rpcResult.data ?? null,
    error: rpcResult.error ?? null,
  });
  return Object.assign(createMockSupabaseClient(options), { rpc });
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
 * アクティブ org での role を解決する `memberships` 参照は別途キューに積む必要がある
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
 *
 * 新しい getSession は x-org-id ヘッダ（アクティブ org）＋ `memberships` で
 * ロールを解決する。そのため:
 * - `memberships` テーブルの先頭に role を返すレコードを差し込む
 * - x-org-id ヘッダ（next/headers モック）に user.orgId をセットする
 */
export function createAuthedMockClient(
  user: AuthUser,
  options: CreateMockOptions = {},
): MockSupabaseClient {
  const tables: TableResults = { ...(options.tables ?? {}) };
  const membershipsQueue = tables.memberships ? [...tables.memberships] : [];
  // getSession の memberships 参照（role 解決）を先頭に差し込む
  membershipsQueue.unshift({
    data: { role: user.role },
    error: null,
  });
  tables.memberships = membershipsQueue;

  const client = createMockSupabaseClient({ ...options, tables });
  withAuthenticatedUser(client, user);
  // getSession が x-org-id ヘッダから読むアクティブ org を設定する
  setActiveOrgHeader(user.orgId);
  return client;
}

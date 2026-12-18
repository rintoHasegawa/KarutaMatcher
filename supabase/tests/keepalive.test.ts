// @vitest-environment node
/**
 * 無料プランの一時停止を防ぐ定期アクセス用の関数 public.keepalive() の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: SPEC_02「認証不要な公開エンドポイント」（anon で呼べる RPC はこれだけ．EXECUTE は anon だけ），
 *       SPEC_01「keepalive（運用用の関数）」，Issue #211。
 * 対象: supabase/migrations/20261217000000_add_keepalive_function.sql
 *   - anon（publishable key だけ）で呼べて，DB の現在時刻を返す
 *   - authenticated・service_role・PUBLIC からは EXECUTE が取り上げられている
 *   - SECURITY INVOKER・search_path が空・STABLE
 *   - テーブルを読み書きしない
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  admin,
  ANON_KEY,
  anonClient,
  createTestUser,
  deleteUsers,
  psql,
  psqlAvailable,
  SUPABASE_URL,
  userClient,
  type TestUser,
} from './audit-test-helpers';

/** DB の時刻とテスト実行環境の時刻のずれの許容幅（同じホストの DB コンテナを想定し，余裕を持たせる） */
const CLOCK_TOLERANCE_MS = 10 * 60 * 1000;

/** keepalive() の戻り値（timestamptz）を検証し，Date にして返す */
function expectTimestamp(value: unknown): Date {
  expect(typeof value).toBe('string');
  const ms = Date.parse(value as string);
  expect(Number.isNaN(ms), `ISO 形式の時刻として解釈できない: ${String(value)}`).toBe(false);
  expect(Math.abs(ms - Date.now())).toBeLessThan(CLOCK_TOLERANCE_MS);
  return new Date(ms);
}

/** psql の出力から `key=value` 形式の行を取り出す（BEGIN 等のコマンドタグを読み飛ばす） */
function pickLines(out: string, key: string): string[] {
  return out
    .split('\n')
    .filter((line) => line.startsWith(`${key}=`))
    .map((line) => line.slice(key.length + 1));
}

describe('keepalive: anon（publishable key）から呼べる', () => {
  it('supabase-js の rpc で成功し，DB の現在時刻が返る', async () => {
    const { data, error } = await anonClient().rpc('keepalive');
    expect(error).toBeNull();
    expectTimestamp(data);
  });

  it('定期アクセスのワークフローと同じ形（POST・apikey ヘッダーだけ・空の JSON）で HTTP 200 になる', async () => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/keepalive`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
      body: '{}',
    });
    const body = await res.text();
    expect(res.status, body).toBe(200);
    expectTimestamp(JSON.parse(body));
  });

  it('呼ぶたびに DB の時刻を返す（固定値ではない）', async () => {
    const first = expectTimestamp((await anonClient().rpc('keepalive')).data);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = expectTimestamp((await anonClient().rpc('keepalive')).data);
    expect(second.getTime()).toBeGreaterThan(first.getTime());
  });
});

describe('keepalive: anon 以外からは呼べない', () => {
  let user: TestUser | undefined;

  beforeAll(async () => {
    user = await createTestUser('keepalive');
  });

  afterAll(async () => {
    if (user) await deleteUsers([user.id]);
  });

  it('ログイン済みの利用者（authenticated）が呼ぶと権限エラーになる', async () => {
    const { data, error } = await userClient(user!).rpc('keepalive');
    expect(data).toBeNull();
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });

  it('service_role（通常はすべて許可される）が呼んでも権限エラーになる', async () => {
    const { data, error } = await admin.rpc('keepalive');
    expect(data).toBeNull();
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });
});

describe.skipIf(!psqlAvailable)('keepalive: 関数の属性と権限（DB で直接確認）', () => {
  it('SECURITY INVOKER・STABLE・search_path が空に固定されている', () => {
    const out = psql(`
      SELECT 'secdef=' || p.prosecdef,
             'volatile=' || p.provolatile::text,
             'config=' || coalesce(array_to_string(p.proconfig, ','), '')
      FROM pg_proc p
      WHERE p.oid = 'public.keepalive()'::regprocedure;
    `);
    const [row] = out.split('\n');
    const [secdef, volatile, config] = row.split('|');
    expect(secdef).toBe('secdef=false');
    expect(volatile).toBe('volatile=s');
    // proconfig は `search_path=""` の形で保存される（SET search_path = '' と同じ）
    expect(config).toMatch(/^config=search_path=(""|)$/);
  });

  it('EXECUTE は anon だけに付き，authenticated・service_role・PUBLIC には無い', () => {
    const out = psql(`
      SELECT 'priv=' || r || ':' || has_function_privilege(r, 'public.keepalive()'::regprocedure, 'EXECUTE')
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
      ORDER BY r;
      SELECT 'public_grants=' || count(*)
      FROM pg_proc p, aclexplode(p.proacl) a
      WHERE p.oid = 'public.keepalive()'::regprocedure
        AND a.grantee = 0
        AND a.privilege_type = 'EXECUTE';
      SELECT 'acl_null=' || (proacl IS NULL) FROM pg_proc WHERE oid = 'public.keepalive()'::regprocedure;
    `);
    expect(pickLines(out, 'priv')).toEqual(['anon:true', 'authenticated:false', 'service_role:false']);
    // proacl が NULL（既定の権限＝PUBLIC に EXECUTE）ではなく，PUBLIC への付与も無い
    expect(pickLines(out, 'acl_null')).toEqual(['false']);
    expect(pickLines(out, 'public_grants')).toEqual(['0']);
  });

  it('anon で呼んでもテーブルを読み書きしない（読み取り専用トランザクションで成功し，テーブルへのアクセスが 0）', () => {
    // 比較用: 同じ方法でテーブルを読むと 0 にならないことを先に確かめる（検出方法の健全性）．
    // anon には organizations に当てはまるポリシーが無く（所属判定のポリシーは TO authenticated．Issue #267），
    // プランナーがスキャンを省くため，比較は行ごとにポリシーを評価する authenticated で読む
    const statSql = `
      SELECT 'access=' || coalesce(sum(coalesce(seq_scan, 0) + coalesce(idx_scan, 0)
                                      + n_tup_ins + n_tup_upd + n_tup_del), 0)
      FROM pg_stat_xact_all_tables
      WHERE schemaname NOT IN ('pg_catalog', 'information_schema', 'pg_toast');
    `;
    const control = psql(`
      BEGIN READ ONLY;
      SET LOCAL ROLE authenticated;
      SELECT count(*) FROM public.organizations;
      RESET ROLE;
      ${statSql}
      ROLLBACK;
    `);
    expect(Number(pickLines(control, 'access')[0])).toBeGreaterThan(0);

    const out = psql(`
      BEGIN READ ONLY;
      SET LOCAL ROLE anon;
      SELECT 'result_not_null=' || (public.keepalive() IS NOT NULL);
      RESET ROLE;
      ${statSql}
      ROLLBACK;
    `);
    expect(pickLines(out, 'result_not_null')).toEqual(['true']);
    expect(pickLines(out, 'access')).toEqual(['0']);
  });
});

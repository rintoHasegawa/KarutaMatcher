// @vitest-environment node
/**
 * AI 連携（MCP）の書き込みの許可と，書き込み関数の認可の統合テスト（ローカル Supabase の実 DB・Auth を叩く）。
 *
 * 対象: supabase/migrations/20261224052204_mcp_write_tools.sql
 * 仕様: docs/05_TECH/TECH_01_MCPサーバー設計.md「書き込みの許可とツール（段階 3）」・SPEC_02「AI クライアント（MCP）からのアクセス」
 *   - 許可は利用者 × 連携ごと．最初は OFF．通常のログインの本人だけが変えられる
 *   - 許可は今の有効な同意に結びつき，解除してつなぎ直すと OFF に戻る
 *   - 書き込み関数は，OAuth のトークン → セッション → 許可 → ロールの順に確かめる
 *   - 許可があっても，テーブルへの直接の書き込みは拒否のまま
 *
 * psql による検証は docker が使えないときだけスキップする。
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  admin,
  anonClient,
  countLogs,
  createOrg,
  deleteUsers,
  psql,
  psqlAvailable,
  serviceClient,
  userClient,
  type TestUser,
} from './audit-test-helpers';
import {
  Fixtures,
  SETUP_TIMEOUT_MS,
  insertMatches,
  insertPlayer,
  listPermissions,
  oauthClient,
  reconnect,
  refreshTokens,
  revokeGrant,
  setPermission,
} from './mcp-write-test-helpers';
import type { OAuthTokens } from './oauth-test-helpers';

const fx = new Fixtures();

let orgId = '';
let foreignOrgId = ''; // user が所属していない会
let user: TestUser;
let writable: OAuthTokens; // user の連携．書き込みを許可済み
let player1 = '';
let player2 = '';
let matchId = '';

const WRITE_FUNCTIONS = ['mcp_record_match_results', 'mcp_create_player', 'mcp_update_player'];

/** 3 つの書き込み関数を，権限さえあれば通る引数で呼ぶ */
async function callAll(client: SupabaseClient, targetOrgId = orgId) {
  return [
    await client.rpc('mcp_record_match_results', {
      p_org_id: targetOrgId,
      p_results: [{ match_id: matchId, winner_id: player1 }],
    }),
    await client.rpc('mcp_create_player', {
      p_org_id: targetOrgId,
      p_player: { name: '認可新規', name_kana: 'にんか', rank: 'C' },
      p_allow_same_name: true,
    }),
    await client.rpc('mcp_update_player', {
      p_org_id: targetOrgId,
      p_player_id: player2,
      p_changes: { rank: 'B' },
    }),
  ];
}

/** 3 つとも status だけを返し（ほかの情報を添えず），何も書いていないこと */
async function expectAllDenied(client: SupabaseClient, status: string, targetOrgId = orgId) {
  const before = await countLogs(orgId);
  const results = await callAll(client, targetOrgId);
  expect(results.map((r) => r.error)).toEqual([null, null, null]);
  expect(results.map((r) => r.data)).toEqual([{ status }, { status }, { status }]);
  expect(await countLogs(orgId)).toBe(before);
}

async function expectAllForbidden(client: SupabaseClient) {
  const before = await countLogs(orgId);
  const results = await callAll(client);
  expect(results.map((r) => r.error?.code)).toEqual(['42501', '42501', '42501']);
  expect(await countLogs(orgId)).toBe(before);
}

/** その連携で書けるか（値を変えない呼び出しではなく，選手の編集が認可を通るか）を status で返す */
async function writeStatus(tokens: OAuthTokens): Promise<string> {
  const { data, error } = await oauthClient(tokens.accessToken).rpc('mcp_update_player', {
    p_org_id: orgId,
    p_player_id: player2,
    p_changes: { rank: 'C' },
  });
  expect(error).toBeNull();
  return (data as { status: string }).status;
}

beforeAll(async () => {
  orgId = await createOrg('mcp-perm');
  foreignOrgId = await createOrg('mcp-perm-foreign');
  fx.orgIds.push(orgId, foreignOrgId);
  user = await fx.user('perm');
  await addMember(user.id, orgId, 'editor');
  player1 = await insertPlayer(orgId, { name: '認可一' });
  player2 = await insertPlayer(orgId, { name: '認可二' });
  [matchId] = await insertMatches([
    { org_id: orgId, date: '2026-12-01', match_no: 1, player1_id: player1, player2_id: player2 },
  ]);
  writable = await fx.connectWritable(user);
}, SETUP_TIMEOUT_MS);

afterAll(() => fx.cleanup(), SETUP_TIMEOUT_MS);

describe('書き込みの許可', () => {
  it('つないだだけでは OFF．ON にすると書け，OFF にすると書けない．繰り返しても同じ', async () => {
    const tokens = await fx.connect(user);
    expect(await listPermissions(user)).not.toContain(tokens.clientId);
    expect(await writeStatus(tokens)).toBe('write_not_allowed');

    for (let i = 0; i < 2; i++) {
      expect((await setPermission(user, tokens.clientId, true)).error).toBeNull();
      expect(await listPermissions(user)).toContain(tokens.clientId);
      expect(await writeStatus(tokens)).toBe('ok');
    }
    for (let i = 0; i < 2; i++) {
      expect((await setPermission(user, tokens.clientId, false)).error).toBeNull();
      expect(await listPermissions(user)).not.toContain(tokens.clientId);
      expect(await writeStatus(tokens)).toBe('write_not_allowed');
    }
  });

  it('許可の指定が null なら ON にしない', async () => {
    const tokens = await fx.connect(user);
    await userClient(user).rpc('set_mcp_write_permission', {
      p_client_id: tokens.clientId,
      p_allowed: null,
    });
    expect(await listPermissions(user)).not.toContain(tokens.clientId);
  });

  it('同意していない連携（存在しない・ほかの利用者だけが同意した）は ON にできない', async () => {
    const other = await fx.user('perm-noconsent');
    for (const clientId of [crypto.randomUUID(), writable.clientId]) {
      const { error } = await setPermission(other, clientId, true);
      expect(error?.message).toBe('mcp_write_permission_no_consent');
      // OFF は同意が無くてもできる（解除の後始末に使うため）
      expect((await setPermission(other, clientId, false)).error).toBeNull();
    }
    expect(await listPermissions(other)).toEqual([]);
    // other が OFF にしても user の許可は変わらない
    expect(await listPermissions(user)).toContain(writable.clientId);
  });

  it('AI のトークン・anon・service role からは，設定も一覧もできない', async () => {
    const target = await fx.connect(user);
    const clients = {
      // 許可のある連携からでも，自分や別の連携の許可は変えられない
      'AI（許可あり）': oauthClient(writable.accessToken),
      'AI（許可なし）': oauthClient(target.accessToken),
      anon: anonClient(),
      'service role': serviceClient(),
    };
    for (const [label, client] of Object.entries(clients)) {
      for (const allowed of [true, false]) {
        for (const clientId of [target.clientId, writable.clientId]) {
          const { error } = await client.rpc('set_mcp_write_permission', {
            p_client_id: clientId,
            p_allowed: allowed,
          });
          expect(error?.code, label).toBe('42501');
        }
      }
      expect((await client.rpc('list_mcp_write_permissions')).error?.code, label).toBe('42501');
    }
    const list = await listPermissions(user);
    expect(list).toContain(writable.clientId);
    expect(list).not.toContain(target.clientId);
  });

  it('表は，本人・AI・anon のどれからも直接読み書きできない', async () => {
    const clients = {
      本人: userClient(user),
      AI: oauthClient(writable.accessToken),
      anon: anonClient(),
    };
    for (const [label, client] of Object.entries(clients)) {
      const table = () => client.from('mcp_write_permissions');
      const results = [
        await table().select('user_id'),
        await table().insert({
          user_id: user.id,
          client_id: crypto.randomUUID(),
          consent_granted_at: new Date().toISOString(),
        }),
        await table().update({ consent_granted_at: '2000-01-01' }).eq('user_id', user.id),
        await table().delete().eq('user_id', user.id),
      ];
      expect(
        results.map((r) => r.error?.code),
        label,
      ).toEqual(['42501', '42501', '42501', '42501']);
    }
    expect(await listPermissions(user)).toContain(writable.clientId);
  });

  it('解除すると無効になって ON にもできず，同じクライアントでつなぎ直しても OFF のまま', async () => {
    const before = await fx.connectWritable(user);
    // 許可の行を消さずに解除する（画面以外の経路での解除にあたる）
    await revokeGrant(user, before.clientId);
    expect(await listPermissions(user)).not.toContain(before.clientId);
    const { error } = await setPermission(user, before.clientId, true);
    expect(error?.message).toBe('mcp_write_permission_no_consent');

    const after = await reconnect(user, before.clientId);
    expect(after.clientId).toBe(before.clientId);
    // 古い行が残っている（行の有無ではなく，同意との一致で無効と判定している）
    const { data: rows } = await admin
      .from('mcp_write_permissions')
      .select('client_id')
      .eq('user_id', user.id)
      .eq('client_id', before.clientId);
    expect(rows).toHaveLength(1);
    expect(await listPermissions(user)).not.toContain(before.clientId);
    expect(await writeStatus(after)).toBe('write_not_allowed');

    // もう一度 ON にすれば書ける．解除前のトークンは使えないまま
    expect((await setPermission(user, before.clientId, true)).error).toBeNull();
    expect(await writeStatus(after)).toBe('ok');
    expect(await writeStatus(before)).toBe('session_revoked');
  });

  it('許可も解除も，本人の別の AI には影響しない', async () => {
    const a = await fx.connectWritable(user);
    const b = await fx.connect(user);
    expect(await writeStatus(b)).toBe('write_not_allowed');
    await revokeGrant(user, a.clientId);
    expect(await writeStatus(writable)).toBe('ok');
    expect(await listPermissions(user)).toContain(writable.clientId);
  });

  it('同じ AI を使う別の利用者には影響しない', async () => {
    const other = await fx.user('perm-other');
    await addMember(other.id, orgId, 'editor');
    // user が許可しているクライアントに，other もつなぐ
    const others = await reconnect(other, writable.clientId);
    expect(await listPermissions(other)).toEqual([]);
    expect(await writeStatus(others)).toBe('write_not_allowed');

    expect((await setPermission(other, writable.clientId, true)).error).toBeNull();
    expect(await writeStatus(others)).toBe('ok');
    expect((await setPermission(other, writable.clientId, false)).error).toBeNull();
    expect(await writeStatus(writable)).toBe('ok');
  });

  it('トークンを更新しても許可は続く', async () => {
    const refreshed = await refreshTokens(await fx.connectWritable(user));
    expect(await listPermissions(user)).toContain(refreshed.clientId);
    expect(await writeStatus(refreshed)).toBe('ok');
  });

  it('利用者を削除すると許可の行も消える', async () => {
    const leaver = await fx.user('perm-leaver');
    await fx.connectWritable(leaver);
    const rows = async () => {
      const { data, error } = await admin
        .from('mcp_write_permissions')
        .select('client_id')
        .eq('user_id', leaver.id);
      expect(error).toBeNull();
      return data;
    };
    expect(await rows()).toHaveLength(1);
    await deleteUsers([leaver.id]);
    expect(await rows()).toEqual([]);
  });
});

describe('書き込み関数の認可（3 つとも）', () => {
  it('通常のログイン・anon・service role は 42501', async () => {
    await expectAllForbidden(userClient(user));
    await expectAllForbidden(anonClient());
    await expectAllForbidden(serviceClient());
  });

  it('解除後のトークンは，期限内でも session_revoked', async () => {
    const tokens = await fx.connectWritable(user);
    await revokeGrant(user, tokens.clientId);
    await expectAllDenied(oauthClient(tokens.accessToken), 'session_revoked');
  });

  it('許可していない連携は write_not_allowed．所属外の会でも同じで，所属の有無を明かさない', async () => {
    const client = oauthClient((await fx.connect(user)).accessToken);
    await expectAllDenied(client, 'write_not_allowed');
    await expectAllDenied(client, 'write_not_allowed', foreignOrgId);
  });

  it('所属していない会と存在しない会は，区別なく org_not_found', async () => {
    const client = oauthClient(writable.accessToken);
    await expectAllDenied(client, 'org_not_found', foreignOrgId);
    await expectAllDenied(client, 'org_not_found', crypto.randomUUID());
  });

  it('viewer は role_forbidden．editor・master・admin は書ける．会を抜けると org_not_found', async () => {
    const member = await fx.user('perm-role');
    await addMember(member.id, orgId, 'viewer');
    const client = oauthClient((await fx.connectWritable(member)).accessToken);
    await expectAllDenied(client, 'role_forbidden');

    const membership = () => admin.from('memberships');
    for (const role of ['editor', 'master', 'admin']) {
      const { error } = await membership()
        .update({ role })
        .eq('user_id', member.id)
        .eq('org_id', orgId);
      expect(error).toBeNull();
      const results = await callAll(client);
      expect(
        results.map((r) => r.data?.status),
        role,
      ).toEqual(['ok', 'ok', 'ok']);
    }

    await membership().delete().eq('user_id', member.id).eq('org_id', orgId);
    await expectAllDenied(client, 'org_not_found');
  });

  it('許可していても，テーブルへの直接の書き込みは拒否する', async () => {
    const client = oauthClient(writable.accessToken);
    const before = await countLogs(orgId);
    const insert = await client.from('players').insert({ org_id: orgId, name: '直接' });
    expect(insert.error?.code).toBe('42501');
    const writes = [
      await client.from('players').update({ name: '直接' }).eq('id', player1).select('id'),
      await client.from('players').delete().eq('id', player1).select('id'),
      await client.from('matches').update({ note: '直接' }).eq('id', matchId).select('id'),
      await client.from('matches').delete().eq('id', matchId).select('id'),
    ];
    // 選手の物理削除は利用者に権限が無いので権限エラー，ほかは RESTRICTIVE ポリシーで 0 行になる
    expect(writes.map((w) => w.error?.code ?? w.data)).toEqual([[], '42501', [], []]);
    expect(await countLogs(orgId)).toBe(before);
    // 読み取りは今までどおりできる（0 行なのは見えないからではない）
    const { data } = await client.from('matches').select('id').eq('id', matchId);
    expect(data).toHaveLength(1);
  });
});

describe('関数の実行権限', () => {
  it('内部関数は，本人・AI・anon・service role のどれからも直接呼べない', async () => {
    const calls: [string, Record<string, unknown>][] = [
      ['mcp_authorize_write', { p_org_id: orgId }],
      [
        'mcp_write_permission_active',
        { p_user_id: user.id, p_client_id: writable.clientId },
      ],
      ['mcp_normalize_name', { p_value: 'a' }],
      ['mcp_trim', { p_value: 'a' }],
      ['mcp_to_hiragana', { p_value: 'a' }],
      ['mcp_text_length', { p_value: 'a' }],
      ['mcp_validate_player', { p_org_id: orgId, p_input: {}, p_require_all: false }],
      ['mcp_rematch_attendance', { p_org_id: orgId, p_names: ['a'], p_player_id: player1 }],
      ['mcp_match_draft_in_progress', { p_org_id: orgId, p_state: {} }],
      ['mcp_match_draft_reference_period', { p_state: {} }],
    ];
    const clients = [
      userClient(user),
      oauthClient(writable.accessToken),
      anonClient(),
      serviceClient(),
    ];
    for (const client of clients) {
      for (const [name, args] of calls) {
        expect((await client.rpc(name, args)).error?.code, name).toBe('42501');
      }
    }
  });

  it.skipIf(!psqlAvailable)(
    '名前に mcp_ を含む関数のうち実行できるのは，authenticated の公開用だけ（内部関数の付け忘れの検出）',
    () => {
      const executable = psql(`
        SELECT r.rolname || ':' || p.proname
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
        CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
        WHERE p.proname ~ 'mcp_' AND p.proname <> 'register_mcp_call'
          AND has_function_privilege(r.rolname, p.oid, 'EXECUTE');
      `).split('\n');
      expect(executable.sort()).toEqual(
        [
          ...WRITE_FUNCTIONS,
          // 認可は mcp_match_draft.test.ts で確かめる
          'mcp_check_write',
          'mcp_save_match_draft',
          'list_mcp_write_permissions',
          'set_mcp_write_permission',
        ]
          .map((name) => `authenticated:${name}`)
          .sort(),
      );
    },
  );
});

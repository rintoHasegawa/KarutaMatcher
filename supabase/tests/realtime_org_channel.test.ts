// @vitest-environment node
/**
 * かるた会ごとの Realtime チャンネル（org:<かるた会 ID>）の統合テスト（ローカル Supabase の実 DB・Realtime を叩く）。
 *
 * 対象: supabase/migrations/20261218000000_realtime_org_channel.sql・
 *       20261224062440_form_share_and_conflict_checks.sql（クライアントからの Broadcast の送信．Issue #258）
 *   - realtime_topic_org_id: トピック 'org:<UUID>' から会 ID を取り出す（形が違えば NULL）
 *   - realtime.messages の RLS: 受信（Broadcast・Presence）はその会のメンバーのみ．
 *     Presence の送信はその会のメンバーのみ．Broadcast の送信はその会の admin・master・editor のみ
 *     （viewer・他の会のメンバー・未ログイン・AI クライアントは拒否）
 *   - realtime_notify_audit_change: 監査ログの記録を起点に db_change { table } を送る．
 *     同じトランザクション・同じ会・同じテーブルは 1 通にまとめる．行の中身・操作者は載せない
 *   - 関数の EXECUTE 権限
 *   - 実際の Realtime サーバー経由で，メンバーは参加・受信でき，非メンバーは参加できない
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 * psql による検証は docker が使えないときだけスキップする。
 */
import {
  createClient,
  type RealtimeSystemPayload,
  type SupabaseClient,
} from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  ANON_KEY,
  SUPABASE_URL,
  addMember,
  admin,
  cleanupOrgs,
  createOrg,
  createTestUser,
  deleteUsers,
  psql,
  psqlAvailable,
  userClient,
  type TestUser,
} from './audit-test-helpers';
import { obtainOAuthToken } from './oauth-test-helpers';

let orgA = '';
let orgB = '';
let editor: TestUser; // orgA の editor
let master: TestUser; // orgA の master
let orgAdmin: TestUser; // orgA の admin
let viewer: TestUser; // orgA の viewer．orgB では editor（ほかの会の権限が効かないことの確認用）
let outsider: TestUser; // orgB の master．orgA には所属しない
const usersToDelete: string[] = [];
const oauthClientsToDelete: string[] = [];

beforeAll(async () => {
  orgA = await createOrg('rt-a');
  orgB = await createOrg('rt-b');
  [editor, master, orgAdmin, viewer, outsider] = await Promise.all([
    createTestUser('rt-editor'),
    createTestUser('rt-master'),
    createTestUser('rt-admin'),
    createTestUser('rt-viewer'),
    createTestUser('rt-outsider'),
  ]);
  usersToDelete.push(editor.id, master.id, orgAdmin.id, viewer.id, outsider.id);
  await addMember(editor.id, orgA, 'editor');
  await addMember(master.id, orgA, 'master');
  await addMember(orgAdmin.id, orgA, 'admin');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(viewer.id, orgB, 'editor');
  await addMember(outsider.id, orgB, 'master');
});

afterAll(async () => {
  for (const id of oauthClientsToDelete) await admin.auth.admin.oauth.deleteClient(id);
  await cleanupOrgs([orgA, orgB]);
  await deleteUsers(usersToDelete);
});

/** 利用者として（authenticated・JWT の sub を設定して）SQL を実行するための前置き */
function asUser(userId: string, topic: string | null, extraClaims: Record<string, unknown> = {}): string {
  const claims = JSON.stringify({ sub: userId, role: 'authenticated', ...extraClaims });
  return `
    SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claims', '${claims}', true);
    SELECT set_config('realtime.topic', '${topic ?? ''}', true);
  `;
}

// ------------------------------------------------------------
// realtime_topic_org_id
// ------------------------------------------------------------

describe.skipIf(!psqlAvailable)('realtime_topic_org_id（トピックから会 ID を取り出す）', () => {
  const ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

  it("'org:<UUID>' なら会 ID を返す", () => {
    expect(psql(`SELECT public.realtime_topic_org_id('org:${ID}');`)).toBe(ID);
  });

  it.each([
    ['UUID でない', 'org:abc'],
    ['接頭辞が違う', `team:${ID}`],
    ['後ろに余計な文字がある', `org:${ID}:x`],
    ['前に余計な文字がある', `xorg:${ID}`],
    ['会 ID が無い', 'org:'],
    ['空文字', ''],
  ])('形が違えば NULL（%s）', (_label, topic) => {
    expect(psql(`SELECT public.realtime_topic_org_id('${topic}') IS NULL;`)).toBe('t');
  });

  it('NULL を渡すと NULL', () => {
    expect(psql(`SELECT public.realtime_topic_org_id(NULL) IS NULL;`)).toBe('t');
  });
});

// ------------------------------------------------------------
// 関数の EXECUTE 権限
// ------------------------------------------------------------

describe.skipIf(!psqlAvailable)('Realtime 用の関数の EXECUTE 権限', () => {
  it('realtime_topic_org_id は authenticated だけが実行できる（anon・service_role・PUBLIC は不可）', () => {
    const out = psql(`
      SELECT r || ':' || has_function_privilege(r, 'public.realtime_topic_org_id(text)', 'EXECUTE')
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r ORDER BY 1;
    `);
    expect(out.split('\n')).toEqual(['anon:false', 'authenticated:true', 'service_role:false']);
  });

  it('realtime_notify_audit_change は anon・authenticated・service_role のいずれも実行できない', () => {
    const out = psql(`
      SELECT r || ':' || has_function_privilege(r, 'public.realtime_notify_audit_change()', 'EXECUTE')
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r ORDER BY 1;
    `);
    expect(out.split('\n')).toEqual(['anon:false', 'authenticated:false', 'service_role:false']);
  });

  it('realtime_notify_audit_change は SECURITY DEFINER で search_path が固定されている', () => {
    const out = psql(`
      SELECT prosecdef || ':' || array_to_string(proconfig, ',')
      FROM pg_proc WHERE oid = 'public.realtime_notify_audit_change()'::regprocedure;
    `);
    expect(out).toBe('true:search_path=""');
  });
});

// ------------------------------------------------------------
// realtime.messages の RLS
// ------------------------------------------------------------

describe.skipIf(!psqlAvailable)('realtime.messages の RLS（private チャンネルの認可）', () => {
  /** postgres で 1 行入れてから，利用者として見える行数を数える（ロールバックして残さない） */
  function visibleCount(
    userId: string,
    topic: string,
    extension: 'broadcast' | 'presence',
  ): number {
    const out = psql(`
      BEGIN;
      INSERT INTO realtime.messages (topic, extension, event, payload, private)
      VALUES ('${topic}', '${extension}', 'test', '{}'::jsonb, true);
      ${asUser(userId, topic)}
      SELECT 'count=' || count(*) FROM realtime.messages WHERE topic = '${topic}' AND event = 'test';
      ROLLBACK;
    `);
    const m = out.match(/count=(\d+)/);
    expect(m).not.toBeNull();
    return Number(m![1]);
  }

  /** 利用者として 1 行入れられるか（ロールバックして残さない） */
  function canInsert(
    userId: string,
    topic: string,
    extension: string,
    extraClaims: Record<string, unknown> = {},
  ): boolean {
    try {
      psql(`
        BEGIN;
        ${asUser(userId, topic, extraClaims)}
        INSERT INTO realtime.messages (topic, extension, event, payload, private)
        VALUES ('${topic}', '${extension}', 'test', '{}'::jsonb, true);
        ROLLBACK;
      `);
      return true;
    } catch (e) {
      expect(String((e as Error).message)).toMatch(/row-level security/);
      return false;
    }
  }

  it.each([['broadcast'], ['presence']] as const)('その会のメンバーは %s を受信できる', (ext) => {
    expect(visibleCount(editor.id, `org:${orgA}`, ext)).toBe(1);
    expect(visibleCount(viewer.id, `org:${orgA}`, ext)).toBe(1);
  });

  it.each([['broadcast'], ['presence']] as const)('他の会のメンバーは %s を受信できない', (ext) => {
    expect(visibleCount(outsider.id, `org:${orgA}`, ext)).toBe(0);
  });

  it('トピックの形が違えば（会 ID を取り出せなければ）メンバーでも受信できない', () => {
    expect(visibleCount(editor.id, `team:${orgA}`, 'broadcast')).toBe(0);
  });

  it('その会のメンバーは Presence（在席）を送信できる', () => {
    expect(canInsert(editor.id, `org:${orgA}`, 'presence')).toBe(true);
    expect(canInsert(viewer.id, `org:${orgA}`, 'presence')).toBe(true);
  });

  // 仕様（Issue #258）: 編集フォームの入力途中の内容は，画面どうしが Broadcast で送り合う
  it('その会の admin・master・editor は Broadcast を送信できる', () => {
    for (const user of [orgAdmin, master, editor]) {
      expect(canInsert(user.id, `org:${orgA}`, 'broadcast')).toBe(true);
    }
  });

  it('viewer は Broadcast を送信できない（ほかの会で editor でも）', () => {
    expect(canInsert(viewer.id, `org:${orgA}`, 'broadcast')).toBe(false);
    // 前提: editor である会のチャンネルには送れる
    expect(canInsert(viewer.id, `org:${orgB}`, 'broadcast')).toBe(true);
  });

  it('他の会のメンバーは master でも Broadcast を送信できない', () => {
    expect(canInsert(outsider.id, `org:${orgA}`, 'broadcast')).toBe(false);
  });

  it('会のチャンネル以外（トピックの形が違う）には editor でも Broadcast を送信できない', () => {
    for (const topic of [`team:${orgA}`, `org:${orgA}:x`, 'org:', 'lobby']) {
      expect(canInsert(editor.id, topic, 'broadcast')).toBe(false);
    }
  });

  it('Broadcast・Presence 以外の種類は editor でも送信できない', () => {
    expect(canInsert(editor.id, `org:${orgA}`, 'postgres_changes')).toBe(false);
  });

  it('AI 連携のトークン（client_id 付き）では，editor 以上でも Broadcast・Presence を送信できない', () => {
    for (const user of [orgAdmin, master, editor]) {
      expect(canInsert(user.id, `org:${orgA}`, 'broadcast', { client_id: 'ai-client' })).toBe(false);
      expect(canInsert(user.id, `org:${orgA}`, 'presence', { client_id: 'ai-client' })).toBe(false);
    }
  });

  it('他の会のメンバーは Presence を送信できない', () => {
    expect(canInsert(outsider.id, `org:${orgA}`, 'presence')).toBe(false);
  });

  it('anon は受信も送信もできない', () => {
    const out = psql(`
      BEGIN;
      INSERT INTO realtime.messages (topic, extension, event, payload, private)
      VALUES ('org:${orgA}', 'broadcast', 'test', '{}'::jsonb, true);
      SET LOCAL ROLE anon;
      SELECT set_config('realtime.topic', 'org:${orgA}', true);
      SELECT 'count=' || count(*) FROM realtime.messages WHERE topic = 'org:${orgA}' AND event = 'test';
      ROLLBACK;
    `);
    expect(out).toMatch(/count=0/);

    for (const extension of ['broadcast', 'presence']) {
      expect(() =>
        psql(`
          BEGIN;
          SET LOCAL ROLE anon;
          SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
          SELECT set_config('realtime.topic', 'org:${orgA}', true);
          INSERT INTO realtime.messages (topic, extension, event, payload, private)
          VALUES ('org:${orgA}', '${extension}', 'test', '{}'::jsonb, true);
          ROLLBACK;
        `),
      ).toThrow(/row-level security|permission denied/);
    }
  });
});

// ------------------------------------------------------------
// 変更の通知（監査ログを起点に realtime.send）
// ------------------------------------------------------------

describe.skipIf(!psqlAvailable)('変更の通知（realtime_notify_audit_change）', () => {
  /**
   * 1 トランザクションで body を実行し，その中で送られた db_change を
   * 'topic|table|private|extension|payload のキー' の形で返す（ロールバックして残さない）
   */
  /** この接続で今あるメッセージの ID を控える（トランザクション内で新しく増えた分だけを見るため） */
  const SNAPSHOT = `CREATE TEMP TABLE _before ON COMMIT DROP AS SELECT id FROM realtime.messages;`;
  const NEW_DB_CHANGES = (topics: string) =>
    `FROM realtime.messages WHERE event = 'db_change' AND topic IN (${topics}) AND id NOT IN (SELECT id FROM _before)`;

  function sentInTransaction(body: string): string[] {
    const out = psql(`
      BEGIN;
      ${SNAPSHOT}
      ${body}
      SELECT 'msg=' || topic || '|' || (payload->>'table') || '|' || private || '|' || extension || '|' ||
             (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(payload) k)
      ${NEW_DB_CHANGES(`'org:${orgA}', 'org:${orgB}'`)}
      ORDER BY 1;
      ROLLBACK;
    `);
    return out
      .split('\n')
      .filter((l) => l.startsWith('msg='))
      .map((l) => l.slice(4))
      .sort();
  }

  it('1 トランザクションで同じ会の同じテーブルを複数行変えても通知は 1 通', () => {
    const msgs = sentInTransaction(`
      INSERT INTO public.players (org_id, name) VALUES ('${orgA}', 'rt1'), ('${orgA}', 'rt2'), ('${orgA}', 'rt3');
      UPDATE public.players SET name = name || '改' WHERE org_id = '${orgA}' AND name LIKE 'rt%';
    `);
    expect(msgs).toEqual([`org:${orgA}|players|true|broadcast|id,table`]);
  });

  it('テーブルが違えば別に通知し，載せるのはテーブル名（と id）だけ', () => {
    const msgs = sentInTransaction(`
      INSERT INTO public.players (org_id, name) VALUES ('${orgA}', 'rt-p1'), ('${orgA}', 'rt-p2');
      INSERT INTO public.matches (org_id, date, match_no, player1_id, player2_id)
      SELECT '${orgA}', '2026-12-01', 1,
             (SELECT id FROM public.players WHERE org_id = '${orgA}' AND name = 'rt-p1'),
             (SELECT id FROM public.players WHERE org_id = '${orgA}' AND name = 'rt-p2');
    `);
    expect(msgs).toEqual([
      `org:${orgA}|matches|true|broadcast|id,table`,
      `org:${orgA}|players|true|broadcast|id,table`,
    ]);
  });

  it('会が違えばそれぞれの会のトピックへ通知する', () => {
    const msgs = sentInTransaction(`
      INSERT INTO public.players (org_id, name) VALUES ('${orgA}', 'rt-a'), ('${orgB}', 'rt-b');
    `);
    expect(msgs).toEqual(
      [
        `org:${orgA}|players|true|broadcast|id,table`,
        `org:${orgB}|players|true|broadcast|id,table`,
      ].sort(),
    );
  });

  it('監査ログに残らない（値が変わらない）更新では通知しない', () => {
    // 既存行を値を変えずに更新する（監査トリガーが記録しない）
    const out = psql(`
      BEGIN;
      INSERT INTO public.players (org_id, name) VALUES ('${orgA}', 'rt-same');
      COMMIT;
      BEGIN;
      ${SNAPSHOT}
      UPDATE public.players SET name = name WHERE org_id = '${orgA}' AND name = 'rt-same';
      SELECT 'count=' || count(*) ${NEW_DB_CHANGES(`'org:${orgA}'`)};
      ROLLBACK;
      DELETE FROM public.players WHERE org_id = '${orgA}' AND name = 'rt-same';
    `);
    expect(out).toMatch(/count=0/);
  });

  it('別のトランザクションでは改めて通知する（まとめるのはトランザクション内だけ）', () => {
    const out = psql(`
      BEGIN;
      ${SNAPSHOT}
      INSERT INTO public.players (org_id, name) VALUES ('${orgA}', 'rt-tx1');
      SELECT 'first=' || count(*) ${NEW_DB_CHANGES(`'org:${orgA}'`)};
      ROLLBACK;
      BEGIN;
      ${SNAPSHOT}
      INSERT INTO public.players (org_id, name) VALUES ('${orgA}', 'rt-tx2');
      SELECT 'second=' || count(*) ${NEW_DB_CHANGES(`'org:${orgA}'`)};
      ROLLBACK;
    `);
    expect(out).toMatch(/first=1/);
    expect(out).toMatch(/second=1/);
  });

  it('ロールバックした変更の通知は残らない', () => {
    const before = psql(
      `SELECT count(*) FROM realtime.messages WHERE topic = 'org:${orgA}' AND event = 'db_change';`,
    );
    psql(`
      BEGIN;
      INSERT INTO public.players (org_id, name) VALUES ('${orgA}', 'rt-rollback');
      ROLLBACK;
    `);
    const after = psql(
      `SELECT count(*) FROM realtime.messages WHERE topic = 'org:${orgA}' AND event = 'db_change';`,
    );
    expect(after).toBe(before);
  });
});

// ------------------------------------------------------------
// 実際の Realtime サーバー経由の参加・受信
// ------------------------------------------------------------

/**
 * 参加・配信の準備・受信を待つ上限．待ち時間ではなく，来なければ失敗とみなす期限（来たらすぐ先へ進む）．
 * 配信の準備は，そのとき開いている他のトランザクション（並列で動く他のテストのものを含む）が終わるまで待たされる
 */
const JOIN_TIMEOUT = 10000;
const READY_TIMEOUT = 20000;
const RECEIVE_TIMEOUT = 8000;
const LIVE_TEST_TIMEOUT = 60000;

describe('Realtime サーバー経由の参加と受信', { timeout: LIVE_TEST_TIMEOUT }, () => {
  const clients: SupabaseClient[] = [];

  // 拒否されたチャンネルは裏で参加し直し続けるため，テストごとに閉じる
  afterEach(async () => {
    for (const c of clients.splice(0)) await c.removeAllChannels();
  });

  function realtimeClient(user: Pick<TestUser, 'token'>): SupabaseClient {
    const c = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      accessToken: async () => user.token,
    });
    clients.push(c);
    return c;
  }

  interface Joined {
    /** 最終的な状態（SUBSCRIBED / CHANNEL_ERROR 等） */
    status: string;
    /** 参加できなかったときの理由 */
    reason: string;
    /** 受け取った db_change の中身（届いた順） */
    received: Record<string, unknown>[];
    /** サーバーからの system メッセージ（配信の準備の結果） */
    system: RealtimeSystemPayload[];
  }

  /** private チャンネルに参加し，最初に決まった状態を返す（配信の準備は待たない） */
  async function join(user: TestUser, topic: string): Promise<Joined> {
    const client = realtimeClient(user);
    await client.realtime.setAuth();
    const received: Joined['received'] = [];
    const system: Joined['system'] = [];
    // replication_ready: DB からの Broadcast の配信（レプリケーション）が始まったら system で知らせてもらう
    const channel = client.channel(topic, {
      config: { private: true, broadcast: { replication_ready: true } },
    });
    channel.on('broadcast', { event: 'db_change' }, ({ payload }) => received.push(payload));
    channel.on('system', {}, (payload: RealtimeSystemPayload) => system.push(payload));
    const { status, reason } = await new Promise<{ status: string; reason: string }>((resolve) => {
      const timer = setTimeout(() => resolve({ status: 'NO_RESPONSE', reason: '' }), JOIN_TIMEOUT);
      channel.subscribe((state, err) => {
        clearTimeout(timer);
        resolve({ status: state, reason: err?.message ?? '' });
      });
    });
    return { status, reason, received, system };
  }

  /**
   * 参加し，DB からの Broadcast の配信が始まるまで待つ．
   * SUBSCRIBED は「参加できた」だけで，配信はその後に始まる．始まる前にコミットした変更は，
   * 遅れて届くのではなく二度と届かないため，保存は必ずこれを待ってから行う
   */
  async function joinAndWaitForDelivery(user: TestUser, topic: string): Promise<Joined> {
    const joined = await join(user, topic);
    expect(joined.status, `参加できない: ${joined.reason}`).toBe('SUBSCRIBED');
    await expect
      .poll(() => joined.system.filter((m) => m.extension === 'system').map((m) => m.status), {
        timeout: READY_TIMEOUT,
        message: '配信の準備（replication_ready）の知らせが来ない',
      })
      .toContain('ok');
    return joined;
  }

  const tables = (j: Joined) => j.received.map((p) => p.table);

  it('メンバーは自分の会のチャンネルに参加でき，他の人の保存で db_change { table } を受け取る', async () => {
    const joined = await joinAndWaitForDelivery(viewer, `org:${orgA}`);

    const { error } = await userClient(editor)
      .from('players')
      .insert({ org_id: orgA, name: 'rt-live' });
    expect(error).toBeNull();

    await expect.poll(() => tables(joined), { timeout: RECEIVE_TIMEOUT }).toContain('players');
    // 行の中身・操作者は載せない
    for (const payload of joined.received) {
      expect(Object.keys(payload).sort()).toEqual(['id', 'table']);
    }
  });

  it('他の会のメンバーはそのチャンネルに参加できない', async () => {
    // Realtime が動いていない・準備中で参加できないだけの場合と区別するため，
    // 同じチャンネルにメンバーは参加できることと，拒否の理由が権限であることを確かめる
    const member = await join(viewer, `org:${orgA}`);
    expect(member.status, `メンバーが参加できない: ${member.reason}`).toBe('SUBSCRIBED');

    const { status, reason } = await join(outsider, `org:${orgA}`);
    expect(status).toBe('CHANNEL_ERROR');
    expect(reason).toMatch(/Unauthorized/);
  });

  it('他の会の変更は自分の会のチャンネルに届かない', async () => {
    const [own, other] = await Promise.all([
      joinAndWaitForDelivery(viewer, `org:${orgA}`),
      joinAndWaitForDelivery(outsider, `org:${orgB}`),
    ]);

    // 1. orgB だけを変え，その通知が実際に配信されたことを orgB のチャンネルで確かめる
    //    （grade_templates を変えるのはこのファイルでここだけなので，他の通知と取り違えない）
    const change = await admin.from('grade_templates').insert({ org_id: orgB, name: 'rt-other' });
    expect(change.error).toBeNull();
    await expect
      .poll(() => tables(other), { timeout: RECEIVE_TIMEOUT })
      .toContain('grade_templates');

    // 2. その後に orgA を変え，その通知が届くまで待つ．通知はコミットの順に配信されるため，
    //    orgB の変更が orgA のチャンネルにも配られていれば，これより先に届いている
    const fence = await admin.from('organizations').update({ name: 'rt-fence' }).eq('id', orgA);
    expect(fence.error).toBeNull();
    await expect.poll(() => tables(own), { timeout: RECEIVE_TIMEOUT }).toContain('organizations');

    expect(tables(own)).not.toContain('grade_templates');
  });

  // 仕様（Issue #258）: 編集フォームの入力途中の内容（クライアントからの Broadcast）
  describe('クライアントからの Broadcast の送信', () => {
    /** 参加して form_share の受信を記録し，送信もできるチャンネルを返す */
    async function joinForShare(user: Pick<TestUser, 'token'>) {
      const client = realtimeClient(user);
      await client.realtime.setAuth();
      const received: unknown[] = [];
      const channel = client.channel(`org:${orgA}`, { config: { private: true } });
      channel.on('broadcast', { event: 'form_share' }, ({ payload }) => received.push(payload.from));
      const status = await new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve('NO_RESPONSE'), JOIN_TIMEOUT);
        channel.subscribe((state) => {
          clearTimeout(timer);
          resolve(state);
        });
      });
      expect(status).toBe('SUBSCRIBED');
      const send = (from: string) =>
        channel.send({ type: 'broadcast', event: 'form_share', payload: { from } });
      return { received, send };
    }

    it('editor が送った内容は viewer にも届き，viewer・AI 連携のトークンが送った内容はだれにも届かない', async () => {
      const oauth = await obtainOAuthToken(editor, oauthClientsToDelete);
      const editorTab = await joinForShare(editor);
      const masterTab = await joinForShare(master);
      const viewerTab = await joinForShare(viewer);
      const aiTab = await joinForShare({ token: oauth.accessToken });

      // 許されない送信を先に行い，その後に editor が送った内容が届いた時点で，先の分が届いていないことを確かめる
      await viewerTab.send('viewer');
      await aiTab.send('ai');
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await editorTab.send('editor');

      await expect.poll(() => viewerTab.received, { timeout: RECEIVE_TIMEOUT }).toContain('editor');
      await expect.poll(() => masterTab.received, { timeout: RECEIVE_TIMEOUT }).toContain('editor');
      expect(viewerTab.received).toEqual(['editor']);
      expect(masterTab.received).toEqual(['editor']);
      expect(editorTab.received).toEqual([]);
    });
  });
});

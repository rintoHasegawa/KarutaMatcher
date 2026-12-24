// @vitest-environment node
/**
 * AI 連携（MCP）からの対戦結果の記録（mcp_record_match_results）の統合テスト（ローカル Supabase の実 DB・Auth を叩く）。
 *
 * 対象: supabase/migrations/20261224052204_mcp_write_tools.sql
 * 仕様: docs/05_TECH/TECH_01_MCPサーバー設計.md「ツールの振る舞い」
 *   - 1 件でも書けないものがあれば 1 件も書かない
 *   - 記録済みの結果・空でない備考を変えるときは，確認した時点の値（overwrite_from）が今の値と一致するときだけ書く
 * 認可は mcp_write_permissions.test.ts で確かめる。
 */
import { spawn } from 'node:child_process';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MAX_CARD_DIFF } from '@/constants/match';
import { MCP_MAX_RESULTS_PER_CALL, MCP_NOTE_MAX_LENGTH } from '@/constants/mcp';

import {
  addMember,
  admin,
  countLogs,
  createOrg,
  logsOf,
  psql,
  psqlAvailable,
  type TestUser,
} from './audit-test-helpers';
import {
  Fixtures,
  SETUP_TIMEOUT_MS,
  insertMatches,
  insertPlayer,
  oauthClient,
} from './mcp-write-test-helpers';

interface Values {
  winner_id: string | null;
  card_diff: number | null;
  note: string;
}

interface RecordResponse {
  status: string;
  results?: Record<string, unknown>[];
  problems?: { match_id: string | null; reason: string; current?: Record<string, unknown> }[];
}

const DB_CONTAINER = process.env.SUPABASE_TEST_DB_CONTAINER ?? 'supabase_db_KarutaMatcher';
const EMPTY: Values = { winner_id: null, card_diff: null, note: '' };

const fx = new Fixtures();
let orgId = '';
let otherOrgId = ''; // editor が両方に所属する別の会
let foreignOrgId = ''; // editor が所属していない会
let editor: TestUser;
let token = '';
let p1 = '';
let p2 = '';
let p3 = '';
let otherMatch = '';
let foreignMatch = '';
let matchNo = 0;

function matchRow(values: Record<string, unknown> = {}) {
  matchNo += 1;
  return {
    org_id: orgId,
    date: '2026-12-01',
    match_no: matchNo,
    player1_id: p1,
    player2_id: p2,
    ...EMPTY,
    is_locked: false,
    ...values,
  };
}

async function newMatch(values: Record<string, unknown> = {}): Promise<string> {
  return (await insertMatches([matchRow(values)]))[0];
}

async function record(results: unknown, headers: Record<string, string> = {}) {
  const { data, error } = await oauthClient(token, headers).rpc('mcp_record_match_results', {
    p_org_id: orgId,
    p_results: results,
  });
  expect(error).toBeNull();
  return data as RecordResponse;
}

async function valuesOf(matchId: string): Promise<Values> {
  const { data, error } = await admin
    .from('matches')
    .select('winner_id, card_diff, note')
    .eq('id', matchId)
    .single();
  expect(error).toBeNull();
  return data as Values;
}

/** 1 件だけの記録が reason で止まり，値が変わらないこと．返された problem を返す */
async function expectRejected(matchId: string, item: Record<string, unknown>, reason: string) {
  const before = await valuesOf(matchId);
  const res = await record([{ match_id: matchId, ...item }]);
  expect(res.status, JSON.stringify(item).slice(0, 100)).toBe('rejected');
  expect(
    res.problems!.map((p) => [p.match_id, p.reason]),
    JSON.stringify(item).slice(0, 100),
  ).toEqual([[matchId, reason]]);
  expect(await valuesOf(matchId)).toEqual(before);
  return res.problems![0];
}

beforeAll(async () => {
  orgId = await createOrg('mcp-rec');
  otherOrgId = await createOrg('mcp-rec-other');
  foreignOrgId = await createOrg('mcp-rec-foreign');
  fx.orgIds.push(orgId, otherOrgId, foreignOrgId);
  editor = await fx.user('rec');
  await addMember(editor.id, orgId, 'editor');
  await addMember(editor.id, otherOrgId, 'editor');
  p1 = await insertPlayer(orgId, { name: '記録一' });
  p2 = await insertPlayer(orgId, { name: '記録二' });
  p3 = await insertPlayer(orgId, { name: '記録三' });
  for (const [org, assign] of [
    [otherOrgId, (id: string) => (otherMatch = id)],
    [foreignOrgId, (id: string) => (foreignMatch = id)],
  ] as const) {
    const a = await insertPlayer(org, { name: '他会一' });
    const b = await insertPlayer(org, { name: '他会二' });
    const [id] = await insertMatches([
      matchRow({ org_id: org, player1_id: a, player2_id: b, winner_id: a, note: '他会の秘密' }),
    ]);
    assign(id);
  }
  token = (await fx.connectWritable(editor)).accessToken;
}, SETUP_TIMEOUT_MS);

afterAll(() => fx.cleanup(), SETUP_TIMEOUT_MS);

describe('記録', () => {
  it('勝者・枚数差・備考を保存し，保存した対戦と前の値を，渡した順に返す', async () => {
    const [a, b] = await insertMatches([matchRow(), matchRow()]);
    const res = await record([
      { match_id: b, winner_id: p2, card_diff: 7, note: '接戦' },
      { match_id: a, winner_id: p1 },
    ]);
    expect(res.status).toBe('ok');
    expect(res.results).toEqual([
      {
        match_id: b,
        date: '2026-12-01',
        match_no: matchNo,
        player1: { id: p1, name: '記録一' },
        player2: { id: p2, name: '記録二' },
        winner_id: p2,
        card_diff: 7,
        note: '接戦',
        is_locked: false,
        changed: true,
        previous: EMPTY,
      },
      expect.objectContaining({
        match_id: a,
        winner_id: p1,
        card_diff: null,
        note: '',
        changed: true,
      }),
    ]);
    expect(await valuesOf(b)).toEqual({ winner_id: p2, card_diff: 7, note: '接戦' });
    expect(await valuesOf(a)).toEqual({ ...EMPTY, winner_id: p1 });
  });

  it('キーを省いた項目は変えない．既にある上限を超える備考も残る', async () => {
    const long = 'あ'.repeat(300);
    const noted = await newMatch({ note: long });
    expect((await record([{ match_id: noted, winner_id: p1, card_diff: 3 }])).status).toBe('ok');
    expect(await valuesOf(noted)).toEqual({ winner_id: p1, card_diff: 3, note: long });

    // 勝者だけを直す（確認つき）と，枚数差・備考は残る
    const from = { winner_id: p1, card_diff: 3, note: long };
    const res = await record([{ match_id: noted, winner_id: p2, overwrite_from: from }]);
    expect(res.status).toBe('ok');
    expect(await valuesOf(noted)).toEqual({ winner_id: p2, card_diff: 3, note: long });
  });

  it('枚数差に null を渡すと未記録に戻る（確認つき）', async () => {
    const from = { winner_id: p1, card_diff: 3, note: '' };
    const id = await newMatch(from);
    await expectRejected(id, { winner_id: p1, card_diff: null }, 'needs_confirmation');
    const item = { match_id: id, winner_id: p1, card_diff: null, overwrite_from: from };
    expect((await record([item])).status).toBe('ok');
    expect(await valuesOf(id)).toEqual({ ...EMPTY, winner_id: p1 });
  });

  it('対戦の組み合わせ・保護・日付など，結果以外のキーは効かない', async () => {
    const id = await newMatch();
    const read = async () =>
      (
        await admin
          .from('matches')
          .select('org_id, date, match_no, player1_id, player2_id, is_locked, player1_rank')
          .eq('id', id)
          .single()
      ).data;
    const before = await read();
    const res = await record([
      {
        match_id: id,
        winner_id: p1,
        org_id: otherOrgId,
        date: '2000-01-01',
        match_no: 999,
        player1_id: p3,
        is_locked: true,
        player1_rank: 'A',
      },
    ]);
    expect(res.status).toBe('ok');
    expect(await read()).toEqual(before);
  });
});

describe('入力の境界', () => {
  it('仕様の上限（50 件・備考 200 文字・枚数差 50）が，アプリの定数と同じ', () => {
    expect([MCP_MAX_RESULTS_PER_CALL, MCP_NOTE_MAX_LENGTH, MAX_CARD_DIFF]).toEqual([50, 200, 50]);
  });

  it('枚数差は 0〜50 の整数だけ', async () => {
    for (const cardDiff of [0, 50]) {
      const id = await newMatch();
      const res = await record([{ match_id: id, winner_id: p1, card_diff: cardDiff }]);
      expect(res.status).toBe('ok');
      expect((await valuesOf(id)).card_diff).toBe(cardDiff);
    }
    const id = await newMatch();
    for (const cardDiff of [51, 100, 1e10, -1, 0.5, 50.5, '5', '', true, [5], { n: 5 }]) {
      await expectRejected(id, { winner_id: p1, card_diff: cardDiff }, 'card_diff_invalid');
    }
  });

  it('備考は 200 文字まで（画面と同じ UTF-16 の数え方）の文字列だけ', async () => {
    for (const note of ['', 'あ'.repeat(200), '𠮷'.repeat(100), '改行\nあり']) {
      const id = await newMatch();
      expect((await record([{ match_id: id, winner_id: p1, note }])).status).toBe('ok');
      expect((await valuesOf(id)).note).toBe(note);
    }
    const id = await newMatch();
    for (const note of ['あ'.repeat(201), '𠮷'.repeat(100) + 'a', null, 1, ['a']]) {
      await expectRejected(id, { winner_id: p1, note }, 'note_invalid');
    }
  });

  it('1〜50 件の配列だけを受け付ける', async () => {
    const ids = await insertMatches(Array.from({ length: 51 }, () => matchRow()));
    const items = ids.map((id) => ({ match_id: id, winner_id: p1 }));
    const invalid = [[], items, null, {}, 'x', [null], [ids[0]], [[items[0]]], [items[0], 1]];
    for (const input of invalid) {
      expect(await record(input)).toEqual({ status: 'invalid_input' });
    }
    expect(await valuesOf(ids[0])).toEqual(EMPTY);

    const res = await record(items.slice(0, 50));
    expect(res.status).toBe('ok');
    expect(res.results!.map((r) => r.match_id)).toEqual(ids.slice(0, 50));
    expect(await valuesOf(ids[49])).toEqual({ ...EMPTY, winner_id: p1 });
    expect(await valuesOf(ids[50])).toEqual(EMPTY);
  });
});

describe('書けない理由', () => {
  it('勝者は対戦の 2 人のどちらか（省略・null・別の選手は winner_not_in_match）', async () => {
    const id = await newMatch();
    for (const item of [{}, { winner_id: null }, { winner_id: p3 }, { winner_id: 'x' }]) {
      await expectRejected(id, item, 'winner_not_in_match');
    }
  });

  it('編集の保護がある対戦は，確認つきでも locked', async () => {
    const from = { winner_id: p1, card_diff: 2, note: '' };
    const id = await newMatch({ ...from, is_locked: true });
    await expectRejected(id, { winner_id: p2, overwrite_from: from }, 'locked');
    await expectRejected(await newMatch({ is_locked: true }), { winner_id: p1 }, 'locked');
  });

  it('同じ対戦を 2 回渡すと duplicate（ID の大文字小文字が違っても）', async () => {
    const id = await newMatch();
    for (const second of [id, id.toUpperCase()]) {
      const res = await record([
        { match_id: id, winner_id: p1 },
        { match_id: second, winner_id: p2 },
      ]);
      expect(res.status).toBe('rejected');
      expect(res.problems!.map((p) => p.reason)).toEqual(['duplicate']);
    }
    expect(await valuesOf(id)).toEqual(EMPTY);
  });

  it('別の会の対戦（所属している会・していない会）は，存在しない ID と同じ not_found で中身を返さない', async () => {
    for (const id of [otherMatch, foreignMatch, crypto.randomUUID()]) {
      const res = await record([{ match_id: id, winner_id: p1 }]);
      expect(res).toEqual({ status: 'rejected', problems: [{ match_id: id, reason: 'not_found' }] });
    }
    // UUID でない・無い ID もエラーにせず not_found
    for (const item of [{ match_id: 'abc' }, { match_id: 1 }, {}]) {
      const res = await record([{ ...item, winner_id: p1 }]);
      expect(res.problems!.map((p) => p.reason)).toEqual(['not_found']);
    }
  });

  it('1 件でも書けなければ 1 件も書かず，書けない対戦の理由を全て返す', async () => {
    const [ok1, locked, recorded, ok2] = await insertMatches([
      matchRow(),
      matchRow({ is_locked: true }),
      matchRow({ winner_id: p1 }),
      matchRow(),
    ]);
    const before = await countLogs(orgId);
    const res = await record([
      { match_id: ok1, winner_id: p1 },
      { match_id: locked, winner_id: p1 },
      { match_id: recorded, winner_id: p2 },
      { match_id: foreignMatch, winner_id: p1 },
      { match_id: ok2, winner_id: p1 },
    ]);
    expect(res.status).toBe('rejected');
    expect(res.results).toBeUndefined();
    expect(Object.fromEntries(res.problems!.map((p) => [p.match_id, p.reason]))).toEqual({
      [locked]: 'locked',
      [recorded]: 'needs_confirmation',
      [foreignMatch]: 'not_found',
    });
    expect(await valuesOf(ok1)).toEqual(EMPTY);
    expect(await valuesOf(ok2)).toEqual(EMPTY);
    expect(await countLogs(orgId)).toBe(before);
  });
});

describe('上書きの確認', () => {
  it('記録済みの勝者・枚数差・空でない備考を変えるには確認が要り，今の値を返す', async () => {
    const cases: [Partial<Values>, Partial<Values>][] = [
      [{ winner_id: p1, card_diff: 5 }, { winner_id: p2 }],
      [{ winner_id: p1, card_diff: 5 }, { winner_id: p1, card_diff: 6 }],
      [{ winner_id: p1 }, { winner_id: p1, card_diff: 6 }],
      [{ card_diff: 5 }, { winner_id: p1 }],
      [{ note: '元' }, { winner_id: p1, note: '別' }],
      [{ note: '元' }, { winner_id: p1, note: '' }],
      [{ winner_id: p1, note: '元' }, { winner_id: p1, note: '別' }],
    ];
    for (const [current, change] of cases) {
      const values = { ...EMPTY, ...current };
      const problem = await expectRejected(await newMatch(values), change, 'needs_confirmation');
      expect(problem.current).toMatchObject(values);
    }
  });

  it('未記録の対戦に，空の備考を足す・同じ備考を付けるのに確認は要らない', async () => {
    const blank = await newMatch();
    expect((await record([{ match_id: blank, winner_id: p1, note: '新' }])).status).toBe('ok');
    const noted = await newMatch({ note: '元' });
    expect((await record([{ match_id: noted, winner_id: p1, note: '元' }])).status).toBe('ok');
    expect(await valuesOf(noted)).toEqual({ ...EMPTY, winner_id: p1, note: '元' });
  });

  it('確認した時点の値が今の値と同じなら書き，前の値を返す', async () => {
    const from = { winner_id: p1, card_diff: 5, note: '元' };
    const id = await newMatch(from);
    const res = await record([
      { match_id: id, winner_id: p2, card_diff: 6, note: '後', overwrite_from: from },
    ]);
    expect(res.status).toBe('ok');
    expect(res.results![0]).toMatchObject({ changed: true, previous: from });
    expect(await valuesOf(id)).toEqual({ winner_id: p2, card_diff: 6, note: '後' });
  });

  it('確認した時点の値が今の値と 1 つでも違う・欠けていると，今の値を返して止める', async () => {
    const now = { winner_id: p1, card_diff: 5, note: '元' };
    const id = await newMatch(now);
    const stale: unknown[] = [
      { ...now, winner_id: p2 },
      { ...now, winner_id: null },
      { ...now, card_diff: 4 },
      { ...now, card_diff: null },
      { ...now, card_diff: '5' },
      { ...now, note: '' },
      { ...now, note: null },
      { winner_id: p1, card_diff: 5 },
      {},
      'x',
      true,
    ];
    for (const from of stale) {
      const problem = await expectRejected(
        id,
        { winner_id: p2, overwrite_from: from },
        'changed_since_confirmation',
      );
      expect(problem.current).toMatchObject(now);
    }
    // null は「付けていない」と同じ
    await expectRejected(id, { winner_id: p2, overwrite_from: null }, 'needs_confirmation');
  });

  it('未記録と確認した後に人が記録していたら止める', async () => {
    const id = await newMatch({ winner_id: p2, card_diff: 1 });
    await expectRejected(
      id,
      { winner_id: p1, overwrite_from: EMPTY },
      'changed_since_confirmation',
    );
  });

  it('同じ値の送り直しは，確認なしで changed: false になり，変更履歴も増えない', async () => {
    const id = await newMatch();
    const item = { match_id: id, winner_id: p1, card_diff: 9, note: '同じ' };
    expect((await record([item])).results![0].changed).toBe(true);
    const before = await countLogs(orgId);
    for (const again of [item, { match_id: id, winner_id: p1 }]) {
      const res = await record([again]);
      expect(res.status).toBe('ok');
      expect(res.results![0]).toMatchObject({ changed: false, card_diff: 9, note: '同じ' });
    }
    expect(await countLogs(orgId)).toBe(before);
  });
});

describe('変更履歴', () => {
  it('本人の操作として，1 回の呼び出しが 1 つの操作に記録される', async () => {
    const ids = await insertMatches([matchRow(), matchRow(), matchRow()]);
    // 監査の操作者は，ヘッダーで別人を名乗っても本人のまま
    const headers = { 'x-audit-actor': crypto.randomUUID() };
    await record(
      ids.slice(0, 2).map((id) => ({ match_id: id, winner_id: p1 })),
      headers,
    );
    await record([{ match_id: ids[2], winner_id: p1 }]);

    const logs = (await logsOf(orgId, { table: 'matches' })).filter(
      (l) => l.action === 'UPDATE' && ids.includes(l.record_id),
    );
    expect(logs).toHaveLength(3);
    for (const log of logs) {
      expect(log).toMatchObject({ user_id: editor.id, actor_type: 'user' });
      expect(log.old_data).toMatchObject({ winner_id: null });
      expect(log.new_data).toMatchObject({ winner_id: p1, updated_by: editor.id });
    }
    const operationOf = (id: string) => logs.find((l) => l.record_id === id)!.operation_id;
    expect(operationOf(ids[0])).toBe(operationOf(ids[1]));
    expect(operationOf(ids[2])).not.toBe(operationOf(ids[0]));
  });
});

describe('同時の書き込み', () => {
  /** 別の接続で対戦の行をロックし，release を呼ぶまで持ち続ける */
  async function lockMatch(id: string): Promise<{ release: () => Promise<void> }> {
    const child = spawn('docker', [
      'exec', '-i', DB_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-qAt',
    ]);
    const closed = new Promise<void>((resolve) => child.on('close', () => resolve()));
    const locked = new Promise<void>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', () => reject(new Error('psql がロックの前に終了した')));
      child.stdout.on('data', (chunk) => String(chunk).includes('locked') && resolve());
    });
    child.stdin.write(
      `BEGIN;\nSELECT 'locked' FROM public.matches WHERE id = '${id}' FOR UPDATE;\n`,
    );
    await locked;
    return {
      release: async () => {
        child.stdin.end('COMMIT;\n');
        await closed;
      },
    };
  }

  it.skipIf(!psqlAvailable)(
    '同じ値を確認した 2 つの接続が同時に上書きすると，1 つだけ成功し，もう 1 つは止まる',
    async () => {
      const from = { winner_id: p1, card_diff: 5, note: '' };
      const id = await newMatch(from);
      const lock = await lockMatch(id);
      const pending = Promise.all(
        [10, 20].map((cardDiff) =>
          record([{ match_id: id, winner_id: p1, card_diff: cardDiff, overwrite_from: from }]),
        ),
      );
      try {
        // 2 つとも関数の中でロックを待っている（= 本当に同時に実行中）ことを確かめてから放す
        await expect
          .poll(
            () =>
              Number(
                psql(`SELECT count(*) FROM pg_stat_activity
                      WHERE wait_event_type = 'Lock' AND query LIKE '%mcp_record_match_results%'
                        AND pid <> pg_backend_pid()`),
              ),
            { timeout: 5000, interval: 100 },
          )
          .toBe(2);
      } finally {
        await lock.release();
      }
      const results = await pending;
      expect(results.map((r) => r.status).sort()).toEqual(['ok', 'rejected']);
      const loser = results.find((r) => r.status === 'rejected')!;
      const saved = await valuesOf(id);
      expect(saved.card_diff).toBe(results[0].status === 'ok' ? 10 : 20);
      expect(loser.problems![0]).toMatchObject({
        reason: 'changed_since_confirmation',
        current: { card_diff: saved.card_diff },
      });
    },
    15_000,
  );

  it('同じ対戦の組を逆の順で同時に渡しても，デッドロックしない', async () => {
    const ids = await insertMatches(Array.from({ length: 20 }, () => matchRow()));
    const items = ids.map((id) => ({ match_id: id, winner_id: p1 }));
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => record(i % 2 === 0 ? items : [...items].reverse())),
    );
    expect(results.map((r) => r.status)).toEqual(Array(6).fill('ok'));
    // 値を変えたのは最初の 1 回だけ
    expect(results.flatMap((r) => r.results!).filter((r) => r.changed)).toHaveLength(20);
  });
});

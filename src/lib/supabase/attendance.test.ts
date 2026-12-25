// @vitest-environment node
/**
 * 出欠表の取り込み・照合（src/lib/supabase/attendance.ts）のテスト．
 * 仕様: SPEC_01「出欠（調整さんの出欠表の取り込み）」，SPEC_02「外部サービス（調整さん）からの取得」「出欠表」
 *
 * 調整さんへの取得（fetch）は vi.stubGlobal で必ずモックする（実際には通信しない）．
 * HTML の読み取り（parse）と名前の照合はモックせず，実際の値で確かめる
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { ATTENDANCE_ANSWER, ATTENDANCE_MESSAGES } from '@/constants/attendance';
import type { Database } from '@/types/database';
import { createAttendanceNameMatcher } from '@/utils/attendance-name';
import {
  createMockRpcClient,
  createMockSupabaseClient,
  type MockRpcClient,
  type MockSupabaseClient,
  type QueryResult,
} from '@/test-utils/supabase-mock';

import {
  attendanceResponseStatus,
  fetchAttendanceMatchPlayers,
  loadChouseisanSheet,
  refreshAttendanceSheet,
  rematchAttendanceResponses,
  saveAttendanceSnapshot,
} from './attendance';

const HASH = '0123456789abcdef0123456789abcdef';
const ORG_ID = 'org-1';
const SHEET_ID = '00000000-0000-4000-8000-0000000000a1';

type Member = { id: number | string; name: string; comment?: string; kouho: number[] };

/** 調整さんの出欠表ページ（window.Chouseisan を埋め込んだ HTML）を組み立てる */
function chouseisanHtml(title: string, choices: string[], members: Member[]): string {
  const data = {
    event: {
      id: 1,
      name: title,
      detail: '',
      upd_datetime: '2026-12-01 10:00:00',
      members: members.map((m, i) => ({ num: i, comment: '', attend: 0, ...m })),
    },
    choices: choices.map((choice, num) => ({ num, choice, fixed: 0 })),
  };
  return `<html><body><script>window.Chouseisan = ${JSON.stringify(data)};</script></body></html>`;
}

const SAMPLE_HTML = chouseisanHtml(
  '2026年12月 練習',
  ['12/2 18:00-19:30', '12/2 19:30-21:00'],
  [
    { id: 11, name: '山田 太郎', comment: '遅れます', kouho: [1, 2] },
    { id: 12, name: '鈴木花子', kouho: [3] },
    { id: 13, name: '見学者', kouho: [0, 1] },
  ],
);

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** service role のクライアントのモック（rpc 付き） */
function createAdmin(tables: Record<string, QueryResult[]> = {}, rpcResult: QueryResult = {}): MockRpcClient {
  return createMockRpcClient({ tables }, rpcResult);
}

function asClient(mock: MockSupabaseClient): SupabaseClient<Database> {
  return mock as unknown as SupabaseClient<Database>;
}

describe('loadChouseisanSheet', () => {
  test('取得して読み取れたら出欠表を返す（取得先はハッシュから組み立てた調整さんの URL）', async () => {
    fetchMock.mockResolvedValue(new Response(SAMPLE_HTML, { status: 200 }));

    const result = await loadChouseisanSheet(HASH, '2026-11-20');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(fetchMock.mock.calls[0][0]).toBe(`https://chouseisan.com/s?h=${HASH}`);
    expect(result.sheet.title).toBe('2026年12月 練習');
    expect(result.sheet.choices.map((c) => c.date)).toEqual(['2026-12-02', '2026-12-02']);
    expect(result.sheet.respondents.map((r) => r.name)).toEqual(['山田 太郎', '鈴木花子', '見学者']);
  });

  test('調整さんが 404 なら 404「出欠表が見つかりませんでした」', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response('not found', { status: 404 }));

    const result = await loadChouseisanSheet(HASH, '2026-11-20');

    expect(result).toEqual({ ok: false, status: 404, message: ATTENDANCE_MESSAGES.sourceNotFound });
  });

  test.each([
    ['5xx', () => fetchMock.mockResolvedValue(new Response('error', { status: 503 }))],
    ['リダイレクト', () => fetchMock.mockResolvedValue(new Response(null, { status: 302 }))],
    ['つながらない', () => fetchMock.mockRejectedValue(new TypeError('fetch failed'))],
  ])('%s なら 502「調整さんにつながりませんでした」', async (_label, arrange) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    arrange();

    const result = await loadChouseisanSheet(HASH, '2026-11-20');

    expect(result).toEqual({ ok: false, status: 502, message: ATTENDANCE_MESSAGES.fetchFailed });
  });

  test('ページの形が想定と違えば 502「読み取れませんでした」で，詳細を console.error に残す', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response('<html>no data</html>', { status: 200 }));

    const result = await loadChouseisanSheet(HASH, '2026-11-20');

    expect(result).toEqual({ ok: false, status: 502, message: ATTENDANCE_MESSAGES.parseFailed });
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe('fetchAttendanceMatchPlayers', () => {
  test('対象かるた会の削除されていない選手だけを読む', async () => {
    const players = [{ id: 'p1', name: '山田太郎', name_kana: 'やまだたろう' }];
    const client = createMockSupabaseClient({ tables: { players: [{ data: players }] } });

    const result = await fetchAttendanceMatchPlayers(asClient(client), ORG_ID);

    expect(result).toEqual({ players, error: null });
    expect(client.calls.players.eq).toContainEqual(['org_id', ORG_ID]);
    expect(client.calls.players.is).toContainEqual(['deleted_at', null]);
  });

  test('読めなかったときはエラーと空の選手を返す', async () => {
    const client = createMockSupabaseClient({ tables: { players: [{ data: null, error: { message: 'fail' } }] } });

    const result = await fetchAttendanceMatchPlayers(asClient(client), ORG_ID);

    expect(result.players).toEqual([]);
    expect(result.error).toEqual({ message: 'fail' });
  });
});

describe('saveAttendanceSnapshot', () => {
  const PLAYERS = [
    { id: 'p-yamada', name: '山田太郎', name_kana: 'やまだたろう' },
    { id: 'p-suzuki1', name: '鈴木花子', name_kana: 'すずきはなこ' },
    { id: 'p-suzuki2', name: '鈴木花子', name_kana: 'すずきはなこ' },
  ];

  async function sheet() {
    fetchMock.mockResolvedValue(new Response(SAMPLE_HTML, { status: 200 }));
    const loaded = await loadChouseisanSheet(HASH, '2026-11-20');
    if (!loaded.ok) throw new Error('failed to load sample');
    return loaded.sheet;
  }

  test('名前を選手に照合してから apply_attendance_snapshot で保存する（1 人一致なら当て，同姓同名・不一致は当てない）', async () => {
    const admin = createAdmin({ players: [{ data: PLAYERS }] });

    const error = await saveAttendanceSnapshot(asClient(admin), ORG_ID, SHEET_ID, await sheet());

    expect(error).toBeNull();
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = admin.rpc.mock.calls[0];
    expect(fn).toBe('apply_attendance_snapshot');
    expect(args.p_org_id).toBe(ORG_ID);
    expect(args.p_sheet_id).toBe(SHEET_ID);
    expect(args.p_title).toBe('2026年12月 練習');
    expect(args.p_choices).toEqual([
      { position: 0, label: '12/2 18:00-19:30', date: '2026-12-02', time_label: '18:00-19:30' },
      { position: 1, label: '12/2 19:30-21:00', date: '2026-12-02', time_label: '19:30-21:00' },
    ]);
    const responses = args.p_responses as Array<Record<string, unknown>>;
    expect(responses).toHaveLength(3);
    // 空白の有無を吸収して一致（1 人だけ）→ 当てる
    expect(responses[0]).toMatchObject({
      source_member_id: '11',
      position: 0,
      name: '山田 太郎',
      name_key: '山田太郎',
      comment: '遅れます',
      answers: [ATTENDANCE_ANSWER.YES, ATTENDANCE_ANSWER.MAYBE],
      player_id: 'p-yamada',
    });
    // 同姓同名（2 人）→ 当てない．候補より短い回答は未回答で埋める
    expect(responses[1]).toMatchObject({
      name: '鈴木花子',
      player_id: null,
      answers: [ATTENDANCE_ANSWER.NO, ATTENDANCE_ANSWER.NONE],
    });
    // 一致する選手なし → 当てない
    expect(responses[2]).toMatchObject({ name: '見学者', player_id: null, comment: null });
  });

  test('照合の相手は service role のクライアントで，対象かるた会の削除されていない選手から読む', async () => {
    const admin = createAdmin({ players: [{ data: PLAYERS }] });

    await saveAttendanceSnapshot(asClient(admin), ORG_ID, SHEET_ID, await sheet());

    expect(admin.calls.players.eq).toContainEqual(['org_id', ORG_ID]);
    expect(admin.calls.players.is).toContainEqual(['deleted_at', null]);
  });

  test('読みでも照合する（カタカナ・ひらがなの違いは吸収）', async () => {
    fetchMock.mockResolvedValue(
      new Response(chouseisanHtml('12月', ['12/2'], [{ id: 1, name: 'ヤマダ タロウ', kouho: [1] }]), {
        status: 200,
      }),
    );
    const loaded = await loadChouseisanSheet(HASH, '2026-11-20');
    if (!loaded.ok) throw new Error('failed to load');
    const admin = createAdmin({ players: [{ data: PLAYERS }] });

    await saveAttendanceSnapshot(asClient(admin), ORG_ID, SHEET_ID, loaded.sheet);

    const responses = admin.rpc.mock.calls[0][1].p_responses as Array<Record<string, unknown>>;
    expect(responses[0].player_id).toBe('p-yamada');
  });

  test('部分一致（苗字だけ）では当てない', async () => {
    fetchMock.mockResolvedValue(
      new Response(chouseisanHtml('12月', ['12/2'], [{ id: 1, name: '山田', kouho: [1] }]), { status: 200 }),
    );
    const loaded = await loadChouseisanSheet(HASH, '2026-11-20');
    if (!loaded.ok) throw new Error('failed to load');
    const admin = createAdmin({ players: [{ data: PLAYERS }] });

    await saveAttendanceSnapshot(asClient(admin), ORG_ID, SHEET_ID, loaded.sheet);

    const responses = admin.rpc.mock.calls[0][1].p_responses as Array<Record<string, unknown>>;
    expect(responses[0].player_id).toBeNull();
  });

  test('選手を読めなければ保存せずにエラーを返す', async () => {
    const admin = createAdmin({ players: [{ data: null, error: { message: 'players failed' } }] });

    const error = await saveAttendanceSnapshot(asClient(admin), ORG_ID, SHEET_ID, await sheet());

    expect(error).toEqual({ message: 'players failed' });
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('保存（DB 関数）に失敗したらそのエラーを返す', async () => {
    const admin = createAdmin({ players: [{ data: PLAYERS }] }, { error: { message: 'rpc failed' } });

    const error = await saveAttendanceSnapshot(asClient(admin), ORG_ID, SHEET_ID, await sheet());

    expect(error).toEqual({ message: 'rpc failed' });
  });
});

describe('refreshAttendanceSheet', () => {
  const TARGET = { id: SHEET_ID, source_hash: HASH, created_at: '2026-11-20T03:00:00.000Z' };

  test('登録済みのハッシュで取得し直して保存する', async () => {
    fetchMock.mockResolvedValue(new Response(SAMPLE_HTML, { status: 200 }));
    const admin = createAdmin({ players: [{ data: [] }] });

    const result = await refreshAttendanceSheet(asClient(admin), ORG_ID, TARGET);

    expect(result).toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toBe(`https://chouseisan.com/s?h=${HASH}`);
    expect(admin.rpc).toHaveBeenCalledWith(
      'apply_attendance_snapshot',
      expect.objectContaining({ p_org_id: ORG_ID, p_sheet_id: SHEET_ID }),
    );
  });

  test('年の書かれていない候補の年は，取り込み直した日ではなく登録した日を基準に決める', async () => {
    fetchMock.mockResolvedValue(
      new Response(chouseisanHtml('練習日程', ['12/2 18:00-19:30'], []), { status: 200 }),
    );
    const admin = createAdmin({ players: [{ data: [] }] });

    await refreshAttendanceSheet(asClient(admin), ORG_ID, { ...TARGET, created_at: '2025-11-20T03:00:00.000Z' });

    const choices = admin.rpc.mock.calls[0][1].p_choices as Array<Record<string, unknown>>;
    expect(choices[0].date).toBe('2025-12-02');
  });

  test('調整さんにつながらなければ保存せずに 502 のメッセージを返す（保存済みの内容は変えない）', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const admin = createAdmin({ players: [{ data: [] }] });

    const result = await refreshAttendanceSheet(asClient(admin), ORG_ID, TARGET);

    expect(result).toEqual({ ok: false, status: 502, message: ATTENDANCE_MESSAGES.fetchFailed });
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(admin.from).not.toHaveBeenCalled();
  });

  test('保存に失敗したら 500「出欠表の保存に失敗しました」', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response(SAMPLE_HTML, { status: 200 }));
    const admin = createAdmin({ players: [{ data: [] }] }, { error: { message: 'rpc failed' } });

    const result = await refreshAttendanceSheet(asClient(admin), ORG_ID, TARGET);

    expect(result).toEqual({ ok: false, status: 500, message: ATTENDANCE_MESSAGES.saveFailed });
  });
});

describe('rematchAttendanceResponses', () => {
  const YAMADA = { id: 'p-yamada', name: '山田太郎', name_kana: 'やまだたろう' };

  /** attendance_responses への update 呼び出し（[値] と，そのときの eq） */
  function updates(admin: MockRpcClient) {
    return admin.calls.attendance_responses?.update ?? [];
  }

  test('名前を正規化したキーで，かるた会のすべての出欠表の回答を探す', async () => {
    const admin = createAdmin({
      players: [{ data: [YAMADA] }],
      attendance_responses: [{ data: [] }],
    });

    const error = await rematchAttendanceResponses(asClient(admin), ORG_ID, ['山田 太郎', 'ヤマダタロウ']);

    expect(error).toBeNull();
    expect(admin.calls.attendance_responses.eq).toContainEqual(['org_id', ORG_ID]);
    const inCalls = admin.calls.attendance_responses.in;
    expect(inCalls).toHaveLength(1);
    expect(inCalls[0][0]).toBe('name_key');
    expect([...(inCalls[0][1] as string[])].sort()).toEqual(['やまだたろう', '山田太郎'].sort());
    // 出欠表では絞り込まない（かるた会のすべての出欠表が対象）
    expect(admin.calls.attendance_responses.eq).not.toContainEqual(expect.arrayContaining(['sheet_id']));
  });

  test('一致する選手が 1 人になった回答を当て，対応が変わらない回答は書かない', async () => {
    const admin = createAdmin({
      players: [{ data: [YAMADA] }],
      attendance_responses: [
        {
          data: [
            { id: 'r1', name: '山田 太郎', player_id: null },
            { id: 'r2', name: 'やまだたろう', player_id: 'p-yamada' },
          ],
        },
        { data: null },
      ],
    });

    const error = await rematchAttendanceResponses(asClient(admin), ORG_ID, ['山田太郎', 'やまだたろう']);

    expect(error).toBeNull();
    expect(updates(admin)).toEqual([[{ player_id: 'p-yamada' }]]);
    expect(admin.calls.attendance_responses.eq).toContainEqual(['id', 'r1']);
    expect(admin.calls.attendance_responses.eq).not.toContainEqual(['id', 'r2']);
  });

  test('同じ名前の選手が 2 人以上になったら，当たっていた回答を外す', async () => {
    const admin = createAdmin({
      players: [{ data: [YAMADA, { ...YAMADA, id: 'p-yamada2' }] }],
      attendance_responses: [{ data: [{ id: 'r1', name: '山田太郎', player_id: 'p-yamada' }] }, { data: null }],
    });

    await rematchAttendanceResponses(asClient(admin), ORG_ID, ['山田太郎']);

    expect(updates(admin)).toEqual([[{ player_id: null }]]);
  });

  test('playerId を指定すると，その選手に当たっている回答も照合し直す（名前が変わっていても外せる）', async () => {
    const admin = createAdmin({
      // 選手は「山田一郎」に改名済み
      players: [{ data: [{ id: 'p-yamada', name: '山田一郎', name_kana: 'やまだいちろう' }] }],
      attendance_responses: [
        { data: [] },
        { data: [{ id: 'r-old', name: '山田太郎', player_id: 'p-yamada' }] },
        { data: null },
      ],
    });

    const error = await rematchAttendanceResponses(asClient(admin), ORG_ID, ['山田一郎'], 'p-yamada');

    expect(error).toBeNull();
    expect(admin.calls.attendance_responses.eq).toContainEqual(['player_id', 'p-yamada']);
    expect(updates(admin)).toEqual([[{ player_id: null }]]);
    expect(admin.calls.attendance_responses.eq).toContainEqual(['id', 'r-old']);
  });

  test('名前と playerId の両方で見つかった同じ回答は 1 回だけ照合する', async () => {
    const row = { id: 'r1', name: '山田太郎', player_id: 'p-old' };
    const admin = createAdmin({
      players: [{ data: [YAMADA] }],
      attendance_responses: [{ data: [row] }, { data: [row] }, { data: null }],
    });

    await rematchAttendanceResponses(asClient(admin), ORG_ID, ['山田太郎'], 'p-old');

    expect(updates(admin)).toEqual([[{ player_id: 'p-yamada' }]]);
  });

  test('書き換えも対象かるた会で絞り込む', async () => {
    const admin = createAdmin({
      players: [{ data: [YAMADA] }],
      attendance_responses: [{ data: [{ id: 'r1', name: '山田太郎', player_id: null }] }, { data: null }],
    });

    await rematchAttendanceResponses(asClient(admin), ORG_ID, ['山田太郎']);

    const eqs = admin.calls.attendance_responses.eq;
    expect(eqs.filter((args) => args[0] === 'org_id' && args[1] === ORG_ID).length).toBeGreaterThanOrEqual(2);
  });

  test('空白だけの名前しかなく playerId も無ければ，何も読まずに終える', async () => {
    const admin = createAdmin();

    const error = await rematchAttendanceResponses(asClient(admin), ORG_ID, ['  ', '']);

    expect(error).toBeNull();
    expect(admin.from).not.toHaveBeenCalled();
  });

  test('選手を読めなければエラーを返し，回答は書かない', async () => {
    const admin = createAdmin({ players: [{ data: null, error: { message: 'players failed' } }] });

    const error = await rematchAttendanceResponses(asClient(admin), ORG_ID, ['山田太郎']);

    expect(error).toEqual({ message: 'players failed' });
    expect(updates(admin)).toEqual([]);
  });

  test('回答を読めなければエラーを返す', async () => {
    const admin = createAdmin({
      players: [{ data: [YAMADA] }],
      attendance_responses: [{ data: null, error: { message: 'responses failed' } }],
    });

    const error = await rematchAttendanceResponses(asClient(admin), ORG_ID, ['山田太郎']);

    expect(error).toEqual({ message: 'responses failed' });
    expect(updates(admin)).toEqual([]);
  });

  test('書き換えに失敗したらエラーを返す', async () => {
    const admin = createAdmin({
      players: [{ data: [YAMADA] }],
      attendance_responses: [
        { data: [{ id: 'r1', name: '山田太郎', player_id: null }] },
        { data: null, error: { message: 'update failed' } },
      ],
    });

    const error = await rematchAttendanceResponses(asClient(admin), ORG_ID, ['山田太郎']);

    expect(error).toEqual({ message: 'update failed' });
  });

  /** 選手のまとめて登録: 名前が 30 件・更新が 10 件を超えても全件を照合し，途中のエラーを返す */
  describe('名前・回答が多いとき', () => {
    const PLAYERS = Array.from({ length: 65 }, (_, i) => ({ id: `p${i}`, name: `選手${i}`, name_kana: 'せんしゅ' }));
    const NAMES = PLAYERS.map((p) => p.name);
    const responsesOf = (from: number, to: number) =>
      PLAYERS.slice(from, to).map((p, i) => ({ id: `r${from + i}`, name: p.name, player_id: null }));
    const FAILED = { data: null, error: { message: 'chunk failed' } };

    test('65 件の名前を分けて探し，見つかった全員分の回答を当てる', async () => {
      const admin = createAdmin({
        players: [{ data: PLAYERS }],
        attendance_responses: [
          { data: responsesOf(0, 30) },
          { data: responsesOf(30, 60) },
          { data: responsesOf(60, 65) },
          { data: null },
        ],
      });

      const error = await rematchAttendanceResponses(asClient(admin), ORG_ID, NAMES);

      expect(error).toBeNull();
      const chunks = admin.calls.attendance_responses.in.map(([, keys]) => keys as string[]);
      expect(chunks.flat().sort()).toEqual([...NAMES].sort());
      expect(Math.max(...chunks.map((keys) => keys.length))).toBeLessThanOrEqual(30);
      expect(updates(admin)).toEqual(PLAYERS.map((p) => [{ player_id: p.id }]));
      const updatedIds = admin.calls.attendance_responses.eq.filter(([column]) => column === 'id').map(([, id]) => id);
      expect(updatedIds).toEqual(PLAYERS.map((_, i) => `r${i}`));
      // 読み取り 3 回と書き換え 65 回の，すべてを会で絞る
      expect(admin.calls.attendance_responses.eq.filter(([column]) => column === 'org_id')).toEqual(
        Array.from({ length: 3 + 65 }, () => ['org_id', ORG_ID]),
      );
    });

    test('2 回目以降の読み取りに失敗したら，エラーを返して何も書かない', async () => {
      const admin = createAdmin({
        players: [{ data: PLAYERS }],
        attendance_responses: [{ data: responsesOf(0, 30) }, FAILED, { data: [] }],
      });

      const error = await rematchAttendanceResponses(asClient(admin), ORG_ID, NAMES);

      expect(error).toEqual(FAILED.error);
      expect(updates(admin)).toEqual([]);
    });

    test.each([1, 10, 11, 25])('25 件の書き換えの %i 件目に失敗したら，エラーを返す', async (failedAt) => {
      const results = Array.from({ length: 25 }, (_, i) => (i + 1 === failedAt ? FAILED : { data: null }));
      const admin = createAdmin({
        players: [{ data: PLAYERS }],
        attendance_responses: [{ data: responsesOf(0, 25) }, ...results],
      });

      const error = await rematchAttendanceResponses(asClient(admin), ORG_ID, NAMES.slice(0, 25));

      expect(error).toEqual(FAILED.error);
    });
  });
});

describe('attendanceResponseStatus', () => {
  const match = createAttendanceNameMatcher([
    { id: 'p1', name: '山田太郎', name_kana: 'やまだたろう' },
    { id: 'p2', name: '鈴木花子', name_kana: 'すずきはなこ' },
    { id: 'p3', name: '鈴木花子', name_kana: 'すずきはなこ' },
  ]);

  test('保存された対応があれば matched', () => {
    expect(attendanceResponseStatus('p1', '山田太郎', match)).toBe('matched');
  });

  test('対応が無く，同じ名前の選手が複数いれば ambiguous', () => {
    expect(attendanceResponseStatus(null, '鈴木 花子', match)).toBe('ambiguous');
  });

  test('対応が無く，一致する選手がいなければ unmatched', () => {
    expect(attendanceResponseStatus(null, '見学者', match)).toBe('unmatched');
  });

  test('対応が無く，今の選手には 1 人一致する（取り込み後に登録された）場合も unmatched（警告は「一致する選手がいない」側）', () => {
    expect(attendanceResponseStatus(null, '山田太郎', match)).toBe('unmatched');
  });
});

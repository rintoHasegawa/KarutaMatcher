// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { API_MESSAGES } from '@/constants/messages';
import { makeRequest } from '@/test-utils/request';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

// 選手の操作の直後の出欠の照合し直し（SPEC_01「出欠」）は service role で行う．
// 照合し直しそのものは src/lib/supabase/attendance.test.ts で確かめるため，ここでは呼ばれ方だけを見る
const mockAdminClient = vi.hoisted(() => ({ current: { admin: true } as unknown }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => mockAdminClient.current),
}));
vi.mock('@/lib/supabase/attendance', () => ({
  rematchAttendanceResponses: vi.fn(async () => null),
}));

import { createAdminClient } from '@/lib/supabase/admin';
import { rematchAttendanceResponses } from '@/lib/supabase/attendance';
import { GET, POST } from './route';

const USER = createAuthUser();

function buildRequest(url: string, init?: RequestInit): NextRequest {
  return makeRequest(url, init);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/players', () => {
  test('未認証なら 401 を返す', async () => {
    mockApiClient.current = createMockSupabaseClient();

    const res = await GET(buildRequest('http://localhost/api/players'));

    expect(res.status).toBe(401);
  });

  test('認証済みなら選手一覧を返す', async () => {
    const players = [{ id: 'p1', name: '山田', grade_options: null }];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: players }] },
    });

    const res = await GET(buildRequest('http://localhost/api/players'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual(players);
  });

  test('Supabase エラー時は 500 を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'db error' } }] },
    });

    const res = await GET(buildRequest('http://localhost/api/players'));
    const body = await res.json();

    expect(res.status).toBe(500);
    // 500 の本文は定型文で，DB のエラー文を含まない（SPEC_01「変更系（mutation）の契約」）
    expect(body.error).toBe(API_MESSAGES.unexpectedError);
    expect(JSON.stringify(body)).not.toContain('db error');
  });

  test('sort_field=grade のとき grade_options.sort_order 昇順に並べ替える', async () => {
    const players = [
      { id: 'p1', name: 'C', grade_options: { sort_order: 3 } },
      { id: 'p2', name: 'A', grade_options: { sort_order: 1 } },
      { id: 'p3', name: 'B', grade_options: { sort_order: 2 } },
    ];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: players }] },
    });

    const res = await GET(buildRequest('http://localhost/api/players?sort_field=grade'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.map((p: { id: string }) => p.id)).toEqual(['p2', 'p3', 'p1']);
  });

  test('grade ソートで grade_options が null の選手は末尾に回る', async () => {
    const players = [
      { id: 'p1', name: 'none', grade_options: null },
      { id: 'p2', name: 'first', grade_options: { sort_order: 1 } },
    ];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: players }] },
    });

    const res = await GET(buildRequest('http://localhost/api/players?sort_field=grade'));
    const body = await res.json();

    expect(body.map((p: { id: string }) => p.id)).toEqual(['p2', 'p1']);
  });

});

/**
 * 仕様（今回合意）: GET ?search= は会の選手を取得してから，JS 側でローマ字・ひらがな・カタカナ・名前で絞り込む．
 * SQL の ilike / or は使わないため，記号を含む検索語はフィルタ注入・ワイルドカードとして効かない．
 */
describe('GET /api/players の search（JS 側の絞り込み）', () => {
  const PLAYERS = [
    { id: 'p1', name: '山田太郎', name_kana: 'やまだたろう', grade_options: null },
    { id: 'p2', name: '佐藤花子', name_kana: 'さとうはなこ', grade_options: null },
    { id: 'p3', name: '田中', name_kana: 'たなか', grade_options: null },
    // 旧形式（カタカナ）の読みが残っていても照合できること
    { id: 'p4', name: '鈴木', name_kana: 'スズキ', grade_options: null },
    { id: 'p5', name: 'Smith', name_kana: 'すみす', grade_options: null },
  ];

  async function search(keyword: string, extraQuery = '', data: object[] = PLAYERS) {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: data.map((p) => ({ ...p })) }] },
    });
    mockApiClient.current = client;
    const res = await GET(
      buildRequest(`http://localhost/api/players?search=${encodeURIComponent(keyword)}${extraQuery}`),
    );
    const body = res.status === 200 ? ((await res.json()) as { id: string }[]) : null;
    return { res, client, ids: body?.map((p) => p.id) ?? null };
  }

  test('SQL の or / ilike は使わない', async () => {
    const { res, client } = await search('やまだ');

    expect(res.status).toBe(200);
    expect(client.calls.players.or ?? []).toHaveLength(0);
    expect(client.calls.players.ilike ?? []).toHaveLength(0);
  });

  test.each([
    ['ローマ字（全体）', 'yamada', ['p1']],
    ['ローマ字（前方の一部）', 'yam', ['p1']],
    ['ローマ字（大文字）', 'YAMADA', ['p1']],
    ['ひらがな', 'やまだ', ['p1']],
    ['カタカナ', 'ヤマダ', ['p1']],
    ['名前（漢字）', '山田', ['p1']],
    ['名前の英字（大文字小文字を無視）', 'smith', ['p5']],
    ['読みの途中の部分', 'はなこ', ['p2']],
    ['カタカナの旧形式の読みにひらがなで当たる', 'すずき', ['p4']],
    ['カタカナの旧形式の読みにローマ字で当たる', 'suzuki', ['p4']],
  ])('%s で絞り込める', async (_label, keyword, expected) => {
    const { res, ids } = await search(keyword);

    expect(res.status).toBe(200);
    expect(ids).toEqual(expected);
  });

  test('どの選手にも一致しなければ空配列を返す', async () => {
    const { res, ids } = await search('zzzz');

    expect(res.status).toBe(200);
    expect(ids).toEqual([]);
  });

  test('search が空なら絞り込まない', async () => {
    const { ids } = await search('');

    expect(ids).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
  });

  // 仕様（Issue #251）: 空白だけのキーワード（半角・全角）は検索なしとして扱い，前後の空白は取り除いて検索する
  test.each([
    ['半角スペースだけ', '   '],
    ['全角スペースだけ', '\u3000\u3000'],
    ['半角・全角の混在', ' \u3000 '],
    ['タブ・改行', '\t\n'],
  ])('search が空白だけ（%s）なら絞り込まない', async (_label, keyword) => {
    const { res, ids } = await search(keyword);

    expect(res.status).toBe(200);
    expect(ids).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
  });

  test.each([
    ['前後に半角スペース（ひらがな）', '  やまだ  ', ['p1']],
    ['前後に全角スペース（ローマ字）', '\u3000yamada\u3000', ['p1']],
    ['前だけ半角スペース（漢字）', ' 田中', ['p3']],
    ['後ろだけ全角スペース（カタカナ）', 'スズキ\u3000', ['p4']],
  ])('search の前後の空白を取り除いて検索する（%s）', async (_label, keyword, expected) => {
    const { res, ids } = await search(keyword);

    expect(res.status).toBe(200);
    expect(ids).toEqual(expected);
  });

  test('search が空白だけでも active=inactive の絞り込みは効く', async () => {
    const { res, client } = await search('   ', '&active=inactive');

    expect(res.status).toBe(200);
    expect(client.calls.players.eq).toContainEqual(['is_active', false]);
  });

  test('PostgREST フィルタDSLの記号（x),name.eq.foo）を含んでも注入されず，一致しなければ 0 件', async () => {
    const players = [...PLAYERS, { id: 'p6', name: 'foo', name_kana: 'ふー', grade_options: null }];
    const { res, client, ids } = await search('x),name.eq.foo', '', players);

    expect(res.status).toBe(200);
    expect(client.calls.players.or ?? []).toHaveLength(0);
    // name.eq.foo が独立した条件として効けば p6 が返ってしまう
    expect(ids).toEqual([]);
  });

  test('% はワイルドカードとして効かない（全件一致しない）', async () => {
    const { res, ids } = await search('%');

    expect(res.status).toBe(200);
    expect(ids).toEqual([]);
  });

  test('_ はワイルドカードとして効かない', async () => {
    const { ids } = await search('_');

    expect(ids).toEqual([]);
  });

  test('" を含んでもエラーにならず，一致しなければ 0 件', async () => {
    const { res, ids } = await search('"');

    expect(res.status).toBe(200);
    expect(ids).toEqual([]);
  });

  test('記号を含む名前は，その記号の文字どおりに一致する', async () => {
    const players = [
      { id: 'q1', name: '100%', name_kana: 'ひゃく', grade_options: null },
      { id: 'q2', name: '1000', name_kana: 'せん', grade_options: null },
    ];
    const { ids } = await search('100%', '', players);

    expect(ids).toEqual(['q1']);
  });

  test('search と active=inactive を併用すると is_active=false・org_id で絞った結果をさらに絞り込む', async () => {
    const { res, client, ids } = await search('山田', '&active=inactive&sort_field=rank&sort_order=desc');

    expect(res.status).toBe(200);
    expect(client.calls.players.eq).toContainEqual(['is_active', false]);
    expect(client.calls.players.eq).toContainEqual(['org_id', 'org-1']);
    expect(ids).toEqual(['p1']);
  });

  test('search 指定時も削除済みの選手は既定で除外される（deleted_at IS NULL）', async () => {
    const { client } = await search('やまだ');

    expect(client.calls.players.is ?? []).toContainEqual(['deleted_at', null]);
  });

  test('search と sort_field=grade を併用すると，絞り込み後に区分順で並ぶ', async () => {
    const players = [
      { id: 'g1', name: '山田一', name_kana: 'やまだいち', grade_options: { sort_order: 3 } },
      { id: 'g2', name: '田中', name_kana: 'たなか', grade_options: { sort_order: 0 } },
      { id: 'g3', name: '山田二', name_kana: 'やまだに', grade_options: { sort_order: 1 } },
    ];
    const { ids } = await search('yamada', '&sort_field=grade', players);

    expect(ids).toEqual(['g3', 'g1']);
  });

  test('search 指定時に Supabase エラーなら 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'db error' } }] },
    });

    const res = await GET(buildRequest('http://localhost/api/players?search=yamada'));

    expect(res.status).toBe(500);
  });
});

describe('GET /api/players の削除済み選手の扱い（include_deleted．Issue #173）', () => {
  /** GET を実行し，players テーブルに対する呼び出し記録を返す */
  async function callGet(query: string) {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: [] }] },
    });
    mockApiClient.current = client;
    const res = await GET(buildRequest(`http://localhost/api/players${query}`));
    return { res, calls: client.calls.players };
  }

  test('include_deleted が無いときは deleted_at IS NULL で絞り込み，org_id で絞る', async () => {
    const { res, calls } = await callGet('?active=all');

    expect(res.status).toBe(200);
    expect(calls.is ?? []).toContainEqual(['deleted_at', null]);
    expect(calls.eq).toContainEqual(['org_id', 'org-1']);
  });

  test('include_deleted=1 のときは deleted_at の絞り込みを外し，org_id では絞る', async () => {
    const { res, calls } = await callGet('?active=all&include_deleted=1');

    expect(res.status).toBe(200);
    const deletedAtFilters = [...(calls.is ?? []), ...(calls.eq ?? []), ...(calls.not ?? [])].filter(
      (args) => args[0] === 'deleted_at',
    );
    expect(deletedAtFilters).toEqual([]);
    expect(calls.eq).toContainEqual(['org_id', 'org-1']);
  });

  test.each(['0', 'true', '', 'yes'])(
    "include_deleted=%s（'1' 以外）のときは deleted_at の絞り込みを外さない",
    async (value) => {
      const { calls } = await callGet(`?active=all&include_deleted=${value}`);

      expect(calls.is ?? []).toContainEqual(['deleted_at', null]);
      expect(calls.eq).toContainEqual(['org_id', 'org-1']);
    },
  );

  test('include_deleted=1 でも active の絞り込みは維持される', async () => {
    const { calls } = await callGet('?active=active&include_deleted=1');

    expect(calls.eq).toContainEqual(['is_active', true]);
    expect(calls.eq).toContainEqual(['org_id', 'org-1']);
  });
});

describe('POST /api/players', () => {
  test('viewer は権限不足で 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '山田', nameKana: 'ヤマダ', rank: 'A' }),
      }),
    );

    expect(res.status).toBe(403);
  });

  test('名前が空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '', nameKana: 'ヤマダ', rank: 'A' }),
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toBe('名前は必須です');
  });

  test('級が不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '山田', nameKana: 'ヤマダ', rank: 'Z' }),
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toBe('級が不正です');
  });

  test('よみが空白のみなら 400「よみは必須です」', async () => {
    mockApiClient.current = createAuthedMockClient(USER);

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '山田', nameKana: '   ', rank: 'A' }),
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toBe('よみは必須です');
  });

  test('名前が最大文字数超過なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: 'あ'.repeat(9), nameKana: 'ヤマダ', rank: 'A' }),
      }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('名前は');
  });

  test('よみが最大文字数超過なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '山田', nameKana: 'あ'.repeat(21), rank: 'A' }),
      }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('よみは20文字以内で入力してください');
  });

  test('正常時は 201 で作成された選手を返す', async () => {
    const created = { id: 'p1', name: '山田' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: created }] },
    });

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '山田', nameKana: 'ヤマダ', rank: 'A' }),
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body).toEqual(created);
  });

  test('insert ペイロードは name/nameKana を trim（カタカナはひらがな化）し org_id・updated_by を付与する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: 'p1' } }] },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '  山田  ', nameKana: '  ヤマダ  ', rank: 'B' }),
      }),
    );

    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      org_id: 'org-1',
      name: '山田',
      name_kana: 'やまだ',
      rank: 'B',
      is_guest: false,
      guest_org_name: null,
      updated_by: 'user-1',
    });
  });

  test('ゲスト選手は guest_org_name を保存し、非ゲストは null になる', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: 'p1' } }] },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({
          name: '客人',
          nameKana: 'キャクジン',
          rank: 'C',
          isGuest: true,
          guestOrgName: '  他会  ',
        }),
      }),
    );

    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.is_guest).toBe(true);
    expect(payload.guest_org_name).toBe('他会');
  });

  test('ひらがなの読みはそのまま保存される', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: 'p1' } }] },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '大野', nameKana: 'おおのー', rank: 'A' }),
      }),
    );

    expect(res.status).toBe(201);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.name_kana).toBe('おおのー');
  });

  test('insert エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'insert fail' } }] },
    });

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '山田', nameKana: 'ヤマダ', rank: 'A' }),
      }),
    );

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe(API_MESSAGES.unexpectedError);
    expect(JSON.stringify(body)).not.toContain('insert fail');
  });
});

/**
 * 仕様（SPEC_01「選手管理 > アクティブ設定」）:
 * POST は isActive（boolean）を players.is_active に保存する．未指定は true，boolean 以外は 400．
 */
describe('POST /api/players のアクティブ設定', () => {
  const BASE = { name: '山田', nameKana: 'ヤマダ', rank: 'A' };

  async function postWith(extra: Record<string, unknown>) {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: 'p1' } }] },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ ...BASE, ...extra }),
      }),
    );
    return { res, client };
  }

  test('isActive: false を送ると is_active=false で登録される', async () => {
    const { res, client } = await postWith({ isActive: false });

    expect(res.status).toBe(201);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.is_active).toBe(false);
  });

  test('isActive: true を送ると is_active=true で登録される', async () => {
    const { res, client } = await postWith({ isActive: true });

    expect(res.status).toBe(201);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.is_active).toBe(true);
  });

  test('isActive が未指定なら is_active=true（アクティブ）で登録される', async () => {
    const { res, client } = await postWith({});

    expect(res.status).toBe(201);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.is_active).toBe(true);
  });

  test.each([
    ['文字列 "false"', 'false'],
    ['文字列 "true"', 'true'],
    ['null', null],
    ['数値 0', 0],
    ['数値 1', 1],
  ])('isActive が boolean 以外（%s）なら 400 を返し，登録しない', async (_label, value) => {
    const { res, client } = await postWith({ isActive: value });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('アクティブの指定が不正です');
    expect(client.calls.players?.insert ?? []).toHaveLength(0);
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: 選手の区分 ID は対象かるた会のテンプレートの区分かを
 * 書き込みより前に検証し，違えば（UUID の形でない場合も含む）400「区分の指定が不正です」．
 * null・空のときは未設定として扱う．
 */
describe('POST /api/players の参照 ID（区分）の検証', () => {
  const BASE = { name: '山田', nameKana: 'ヤマダ', rank: 'A' };
  const TEMPLATE_ID = '00000000-0000-4000-8000-0000000000d1';
  const GRADE_ID = '00000000-0000-4000-8000-0000000000b1';
  const OTHER_ORG_GRADE = '00000000-0000-4000-8000-0000000000b9';
  const INVALID = '区分の指定が不正です';

  function post(extra: Record<string, unknown>) {
    return POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ ...BASE, ...extra }),
      }),
    );
  }

  test('この会のテンプレートの区分なら登録し，grade_option_id に保存する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: TEMPLATE_ID } }],
        grade_options: [{ data: { id: GRADE_ID } }],
        players: [{ data: { id: 'p1' } }],
      },
    });
    mockApiClient.current = client;

    const res = await post({ gradeOptionId: GRADE_ID });

    expect(res.status).toBe(201);
    expect(client.calls.organizations.eq).toContainEqual(['id', USER.orgId]);
    expect(client.calls.grade_options.eq).toContainEqual(['id', GRADE_ID]);
    expect(client.calls.grade_options.eq).toContainEqual(['template_id', TEMPLATE_ID]);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.grade_option_id).toBe(GRADE_ID);
  });

  test('別の会のテンプレートの区分（この会のテンプレートで絞って 0 件）なら 400 で登録しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: TEMPLATE_ID } }],
        grade_options: [{ data: null }],
        players: [{ data: { id: 'p1' } }],
      },
    });
    mockApiClient.current = client;

    const res = await post({ gradeOptionId: OTHER_ORG_GRADE });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expect(client.calls.players).toBeUndefined();
  });

  test('テンプレート未設定の会で区分を指定すると 400 で登録しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: null } }],
        grade_options: [{ data: { id: GRADE_ID } }],
        players: [{ data: { id: 'p1' } }],
      },
    });
    mockApiClient.current = client;

    const res = await post({ gradeOptionId: GRADE_ID });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expect(client.calls.players).toBeUndefined();
  });

  test.each([
    ['UUID の形でない文字列', 'not-a-uuid'],
    ['数値', 1],
  ])('区分 ID が %s なら 400 で，区分の問い合わせも登録もしない', async (_label, gradeOptionId) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: 'p1' } }] },
    });
    mockApiClient.current = client;

    const res = await post({ gradeOptionId });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expect(client.calls.organizations).toBeUndefined();
    expect(client.calls.grade_options).toBeUndefined();
    expect(client.calls.players).toBeUndefined();
  });

  test.each([
    ['null', null],
    ['空文字', ''],
    ['未指定', undefined],
  ])('区分 ID が %s なら区分を問い合わせず，未設定（null）で登録する', async (_label, gradeOptionId) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: 'p1' } }] },
    });
    mockApiClient.current = client;

    const res = await post({ gradeOptionId });

    expect(res.status).toBe(201);
    expect(client.calls.organizations).toBeUndefined();
    expect(client.calls.grade_options).toBeUndefined();
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.grade_option_id).toBeNull();
  });

  test('区分の取得でエラーなら 500 で登録しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: TEMPLATE_ID } }],
        grade_options: [{ data: null, error: { message: 'fail' } }],
        players: [{ data: { id: 'p1' } }],
      },
    });
    mockApiClient.current = client;

    const res = await post({ gradeOptionId: GRADE_ID });

    expect(res.status).toBe(500);
    expect(client.calls.players).toBeUndefined();
  });
});

/**
 * 仕様（今回合意）: POST の nameKana は trim → カタカナをひらがな化してから検証する．
 * ひらがな（ぁ〜ゖ・ゝゞ・ー）以外を含めば 400「よみはひらがなで入力してください」，
 * 空・空白のみは 400「よみは必須です」，最大文字数（20）超過は 400．
 */
describe('POST /api/players のよみ（ひらがな）の検証', () => {
  const BASE = { name: '山田', rank: 'A' };

  async function postKana(nameKana: unknown) {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: 'p1' } }] },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ ...BASE, nameKana }),
      }),
    );
    return { res, client };
  }

  test.each([
    ['カタカナ', 'ヤマダ', 'やまだ'],
    ['カタカナとひらがなの混在', 'やマダ', 'やまだ'],
    ['小書き・ヴ・ヵヶ', 'ァィゥェォッャュョヮヴヵヶ', 'ぁぃぅぇぉっゃゅょゎゔゕゖ'],
    ['踊り字（カタカナ）', 'ヽヾ', 'ゝゞ'],
    ['長音符を含むカタカナ', 'オーノ', 'おーの'],
    ['前後に全角空白', '　ヤマダ　', 'やまだ'],
    ['前後に半角空白・タブ', ' \tやまだ ', 'やまだ'],
  ])('%s はひらがなにして保存する', async (_label, input, expected) => {
    const { res, client } = await postKana(input);

    expect(res.status).toBe(201);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.name_kana).toBe(expected);
  });

  test.each([
    ['英字', 'yamada'],
    ['漢字', '山田'],
    ['半角カナ', 'ﾔﾏﾀﾞ'],
    ['途中の半角空白', 'やま だ'],
    ['途中の全角空白', 'やま　だ'],
    ['中黒「・」', 'やまだ・たろう'],
    ['数字', 'やまだ1'],
    ['記号', 'やまだ!'],
  ])('%s を含むと 400「よみはひらがなで入力してください」で登録しない', async (_label, input) => {
    const { res, client } = await postKana(input);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('よみはひらがなで入力してください');
    expect(client.calls.players?.insert ?? []).toHaveLength(0);
  });

  test.each([
    ['空文字', ''],
    ['半角空白のみ', '   '],
    ['全角空白のみ', '　　'],
    ['未指定', undefined],
  ])('よみが %s なら 400「よみは必須です」', async (_label, input) => {
    const { res, client } = await postKana(input);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('よみは必須です');
    expect(client.calls.players?.insert ?? []).toHaveLength(0);
  });

  test('よみがちょうど 20 文字なら登録できる', async () => {
    const { res } = await postKana('あ'.repeat(20));

    expect(res.status).toBe(201);
  });

  test('前後の空白を除いて 20 文字なら登録できる', async () => {
    const { res, client } = await postKana(`  ${'あ'.repeat(20)}  `);

    expect(res.status).toBe(201);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.name_kana).toBe('あ'.repeat(20));
  });

  test('カタカナ 21 文字は 400（文字数超過）', async () => {
    const { res } = await postKana('ア'.repeat(21));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('よみは20文字以内で入力してください');
  });
});

/**
 * 仕様（SPEC_01「出欠」の「選手として登録」「選手の操作の後の照合し直し」，SPEC_02「外部サービス（調整さん）からの取得」）:
 * 登録の直後に，登録した選手の名前・読み（attendanceName があればその名前も）の回答を service role で照合し直す．
 * attendanceName は 100 文字以内の文字列（それ以外は 400）．照合し直しに失敗しても登録は成功（201）
 */
describe('POST /api/players の出欠の照合し直し（Issue #208）', () => {
  const CREATED = { id: 'p-new', name: '山田太郎', name_kana: 'やまだたろう' };

  function postPlayer(body: Record<string, unknown>) {
    return POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '山田太郎', nameKana: 'やまだたろう', rank: 'A', ...body }),
      }),
    );
  }

  test('登録の直後に，登録した名前・読みで照合し直す（service role・操作者付き）', async () => {
    mockApiClient.current = createAuthedMockClient(USER, { tables: { players: [{ data: CREATED }] } });

    const res = await postPlayer({});

    expect(res.status).toBe(201);
    expect(vi.mocked(createAdminClient)).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: USER.id, operationId: expect.any(String) }),
    );
    expect(vi.mocked(rematchAttendanceResponses)).toHaveBeenCalledTimes(1);
    const [admin, orgId, names, playerId] = vi.mocked(rematchAttendanceResponses).mock.calls[0];
    expect(admin).toBe(mockAdminClient.current);
    expect(orgId).toBe(USER.orgId);
    expect(names).toEqual(expect.arrayContaining(['山田太郎', 'やまだたろう']));
    expect(playerId).toBeUndefined();
  });

  test('attendanceName を付けると，その名前も照合し直す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, { tables: { players: [{ data: CREATED }] } });

    const res = await postPlayer({ attendanceName: '山田 太郎' });

    expect(res.status).toBe(201);
    const names = vi.mocked(rematchAttendanceResponses).mock.calls[0][2];
    expect(names).toEqual(expect.arrayContaining(['山田太郎', 'やまだたろう', '山田 太郎']));
  });

  test('attendanceName が null なら指定なしとして登録する', async () => {
    mockApiClient.current = createAuthedMockClient(USER, { tables: { players: [{ data: CREATED }] } });

    const res = await postPlayer({ attendanceName: null });

    expect(res.status).toBe(201);
    expect(vi.mocked(rematchAttendanceResponses)).toHaveBeenCalledTimes(1);
  });

  test('attendanceName がちょうど 100 文字なら受け付ける', async () => {
    mockApiClient.current = createAuthedMockClient(USER, { tables: { players: [{ data: CREATED }] } });

    const res = await postPlayer({ attendanceName: 'あ'.repeat(100) });

    expect(res.status).toBe(201);
  });

  test.each([
    ['101 文字', 'あ'.repeat(101)],
    ['数値', 123],
    ['配列', ['山田']],
    ['オブジェクト', { name: '山田' }],
  ])('attendanceName が %s なら 400 で登録しない', async (_label, attendanceName) => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: CREATED }] } });
    mockApiClient.current = client;

    const res = await postPlayer({ attendanceName });

    expect(res.status).toBe(400);
    expect(client.calls.players?.insert).toBeUndefined();
    expect(vi.mocked(rematchAttendanceResponses)).not.toHaveBeenCalled();
  });

  test('照合し直しに失敗しても登録は 201 で成功し，エラーをログに出す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, { tables: { players: [{ data: CREATED }] } });
    vi.mocked(rematchAttendanceResponses).mockResolvedValueOnce({
      message: 'rematch failed',
    } as Awaited<ReturnType<typeof rematchAttendanceResponses>>);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await postPlayer({ attendanceName: '山田太郎' });

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(CREATED);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  test('登録に失敗したときは照合し直さない', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'insert failed' } }] },
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await postPlayer({ attendanceName: '山田太郎' });

    expect(res.status).toBe(500);
    expect(vi.mocked(rematchAttendanceResponses)).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  test('viewer は 403 で照合し直さない', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });

    const res = await postPlayer({ attendanceName: '山田太郎' });

    expect(res.status).toBe(403);
    expect(vi.mocked(rematchAttendanceResponses)).not.toHaveBeenCalled();
    expect(vi.mocked(createAdminClient)).not.toHaveBeenCalled();
  });
});

/**
 * 期待（入力検証）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」．
 * isGuest は boolean のみ（違えば 400「ゲストの指定が不正です」）．
 * guestOrgName はゲストとして保存するときだけ検証する（数値は 400「所属かるた会の指定が不正です」，
 * 7 文字以上は 400「所属かるた会は6文字以内で入力してください」）．非ゲストでは形を問わず捨てて null で保存する．
 * 不正な入力では選手を insert せず，出欠の照合し直しもしない
 */
describe('POST /api/players の入力検証', () => {
  const VALID = { name: '客人', nameKana: 'きゃくじん', rank: 'C' };

  function post(raw: string): NextRequest {
    return buildRequest('http://localhost/api/players', { method: 'POST', body: raw });
  }

  /** 認証（memberships）以外のテーブルに触れず，照合し直しもしていない */
  function expectNoWrites(client: ReturnType<typeof createAuthedMockClient>) {
    expect(Object.keys(client.calls).filter((t) => t !== 'memberships')).toEqual([]);
    expect(rematchAttendanceResponses).not.toHaveBeenCalled();
  }

  test.each([
    ['壊れた JSON', '{"name":'],
    ['null', 'null'],
    ['配列', '[{"name":"山田"}]'],
    ['数値', '1'],
  ])('ボディが %s なら 400 で登録しない', async (_label, raw) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(post(raw));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    expectNoWrites(client);
  });

  test.each([
    ['文字列の "true"', 'true'],
    ['数値の 1', 1],
    ['null', null],
  ])('isGuest が %s なら 400 で登録しない', async (_label, isGuest) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, isGuest })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('ゲストの指定が不正です');
    expectNoWrites(client);
  });

  test('ゲストで guestOrgName が数値なら 400 で登録しない', async () => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, isGuest: true, guestOrgName: 123 })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('所属かるた会の指定が不正です');
    expectNoWrites(client);
  });

  test('ゲストで guestOrgName が 7 文字なら 400 で登録しない', async () => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, isGuest: true, guestOrgName: 'あいうえおかき' })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('所属かるた会は6文字以内で入力してください');
    expectNoWrites(client);
  });

  test('ゲストで guestOrgName が 6 文字ちょうど（前後の空白は除く）なら登録できる', async () => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: 'p1' } }] } });
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, isGuest: true, guestOrgName: '  あいうえおか  ' })));
    expect(res.status).toBe(201);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.is_guest).toBe(true);
    expect(payload.guest_org_name).toBe('あいうえおか');
  });

  test.each([
    ['null', null],
    ['空白だけ', '   '],
  ])('ゲストで guestOrgName が %s なら null で登録する', async (_label, guestOrgName) => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: 'p1' } }] } });
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, isGuest: true, guestOrgName })));
    expect(res.status).toBe(201);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.is_guest).toBe(true);
    expect(payload.guest_org_name).toBeNull();
  });

  test.each([
    ['数値', 123],
    ['7 文字', 'あいうえおかき'],
  ])('isGuest=false なら guestOrgName が %s でも登録でき，guest_org_name は null', async (_label, guestOrgName) => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: 'p1' } }] } });
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, isGuest: false, guestOrgName })));
    expect(res.status).toBe(201);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.is_guest).toBe(false);
    expect(payload.guest_org_name).toBeNull();
  });

  test('isGuest 未指定なら guestOrgName が数値でも登録でき，非ゲスト・guest_org_name は null', async () => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: 'p1' } }] } });
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, guestOrgName: 123 })));
    expect(res.status).toBe(201);
    const payload = client.calls.players.insert[0][0] as Record<string, unknown>;
    expect(payload.is_guest).toBe(false);
    expect(payload.guest_org_name).toBeNull();
  });

  test.each([
    ['未指定', undefined],
    ['数値', 1],
    ['配列', ['A']],
  ])('rank が %s なら 400 で登録しない', async (_label, rank) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, rank })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('級が不正です');
    expectNoWrites(client);
  });

  test.each([
    ['数値', 123, '名前は必須です'],
    ['空白だけ', '   ', '名前は必須です'],
    ['9 文字', 'あ'.repeat(9), '名前は8文字以内で入力してください'],
  ])('名前が %s なら 400 で登録しない', async (_label, name, message) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, name })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
    expectNoWrites(client);
  });

  test('名前は前後の空白を除いて 8 文字なら，除いた値で登録する', async () => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: 'p1' } }] } });
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, name: `  ${'あ'.repeat(8)}  ` })));
    expect(res.status).toBe(201);
    expect(client.calls.players.insert[0][0]).toMatchObject({ name: 'あ'.repeat(8) });
  });

  // 上の行ほど多くの項目が不正．先に検証する項目から 1 つずつ直すと，次の項目の文言に変わる
  const LAST_INVALID = { gradeOptionId: 'not-a-uuid' };
  const FROM_ACTIVE = { ...LAST_INVALID, isActive: 'true' };
  const FROM_GUEST_ORG = { ...FROM_ACTIVE, isGuest: true, guestOrgName: 123 };
  const FROM_GUEST = { ...FROM_GUEST_ORG, isGuest: 'true' };
  const FROM_ATTENDANCE_NAME = { ...FROM_GUEST, attendanceName: 1 };
  const FROM_RANK = { ...FROM_ATTENDANCE_NAME, rank: 'G' };
  const FROM_NAME_KANA = { ...FROM_RANK, nameKana: '漢字' };
  const FROM_NAME = { ...FROM_NAME_KANA, name: '' };

  test.each([
    ['名前', '名前は必須です', FROM_NAME],
    ['よみ', 'よみはひらがなで入力してください', FROM_NAME_KANA],
    ['級', '級が不正です', FROM_RANK],
    ['出欠表の名前', '出欠表の名前の指定が不正です', FROM_ATTENDANCE_NAME],
    ['ゲスト', 'ゲストの指定が不正です', FROM_GUEST],
    ['所属かるた会', '所属かるた会の指定が不正です', FROM_GUEST_ORG],
    ['アクティブ', 'アクティブの指定が不正です', FROM_ACTIVE],
    ['区分', '区分の指定が不正です', LAST_INVALID],
  ])('%s 以降の項目がすべて不正なら，400「%s」だけを返す（検証の順）', async (_label, message, invalid) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(post(JSON.stringify({ ...VALID, ...invalid })));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: message });
    expectNoWrites(client);
  });
});

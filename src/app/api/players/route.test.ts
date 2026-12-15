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

  test('search に PostgREST フィルタDSLの特殊文字が含まれても or 句の構造を壊さない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: [] }] },
    });
    mockApiClient.current = client;

    // カンマ・括弧・ドットで or() のフィルタDSLをブレイクアウトしようとする入力
    await GET(buildRequest(`http://localhost/api/players?search=${encodeURIComponent('x),name.eq.foo')}`));

    const orArg = client.calls.players.or?.[0]?.[0] as string;
    // 攻撃者の入力（`,` `(` `)` を含む）はダブルクォートで囲まれ、フィルタDSLの
    // 区切りとして解釈されない。よって `name.eq.foo` は独立した条件にならず、
    // あくまで ilike の検索値の一部（クォート内）として扱われる。
    // 期待する形: name.ilike."%x),name.eq.foo%",name_kana.ilike."%x),name.eq.foo%"
    expect(orArg).toBe('name.ilike."%x),name.eq.foo%",name_kana.ilike."%x),name.eq.foo%"');
    // トップレベル（クォート外）に注入されたオペレータが無いことを確認する。
    // クォートで囲まれた検索値を除去すると、残るのは想定どおりの2条件の骨格のみ。
    const skeleton = orArg.replace(/"(?:\\.|[^"\\])*"/g, 'VALUE');
    expect(skeleton).toBe('name.ilike.VALUE,name_kana.ilike.VALUE');
  });

  test('search の LIKE ワイルドカード（% _）はリテラルとしてエスケープされる', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: [] }] },
    });
    mockApiClient.current = client;

    await GET(buildRequest(`http://localhost/api/players?search=${encodeURIComponent('100%_a')}`));

    const orArg = client.calls.players.or?.[0]?.[0] as string;
    // ユーザー入力中の % と _ はエスケープされ、ワイルドカードとして解釈されない。
    // クォート値内なので LIKE エスケープ用バックスラッシュは二重化される（\\% \\_）。
    expect(orArg).toContain('100\\\\%\\\\_a');
    // 素の（エスケープされていない）% _ が値として残っていないこと
    expect(orArg).not.toContain('100%_a');
  });

  test('search 指定時は or(ilike) フィルタ、active=inactive 時は is_active=false が適用される', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: [] }] },
    });
    mockApiClient.current = client;

    await GET(
      buildRequest('http://localhost/api/players?search=山田&active=inactive&sort_field=rank&sort_order=desc'),
    );

    // or 句に検索語が渡る
    const orArgs = client.calls.players.or?.[0]?.[0] as string;
    expect(orArgs).toContain('山田');
    // active=inactive で is_active=false を eq する
    const eqCalls = client.calls.players.eq.map((args) => args);
    expect(eqCalls).toContainEqual(['is_active', false]);
    // org_id でスコープされる
    expect(eqCalls).toContainEqual(['org_id', 'org-1']);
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

  test('ナマエ（カナ）が空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '山田', nameKana: '   ', rank: 'A' }),
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toBe('ナマエ（カナ）は必須です');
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

  test('カナが最大文字数超過なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);

    const res = await POST(
      buildRequest('http://localhost/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: '山田', nameKana: 'ア'.repeat(21), rank: 'A' }),
      }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('ナマエ（カナ）は');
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

  test('insert ペイロードは name/nameKana を trim し org_id・updated_by を付与する', async () => {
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
      name_kana: 'ヤマダ',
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

// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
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

import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { createAdminClient } from '@/lib/supabase/admin';
import { rematchAttendanceResponses } from '@/lib/supabase/attendance';
import { GET, PATCH, DELETE } from './route';

const USER = createAuthUser();

// ID は UUID の形（route はパスの ID が UUID の形でないとき 404 を返す）
const PLAYER_ID = '00000000-0000-4000-8000-0000000000a1';
const OTHER_ORG_PLAYER = '00000000-0000-4000-8000-0000000000f1';
const TEMPLATE_ID = '00000000-0000-4000-8000-0000000000d1';
const GRADE_ID = '00000000-0000-4000-8000-0000000000b1';
const OTHER_ORG_GRADE = '00000000-0000-4000-8000-0000000000b9';

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest(`http://localhost/api/players/${PLAYER_ID}`, init);
}

function makeParams(id = PLAYER_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/players/[id]', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest(), makeParams());
    expect(res.status).toBe(401);
  });

  test('選手が見つかれば 200', async () => {
    const player = { id: PLAYER_ID, name: '山田' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: player }] },
    });
    const res = await GET(buildRequest(), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(player);
  });

  test('選手が見つからなければ 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'not found' } }] },
    });
    const res = await GET(buildRequest(), makeParams());
    expect(res.status).toBe(404);
  });
});

describe('PATCH /api/players/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(),
    );
    expect(res.status).toBe(403);
  });

  test('名前が空文字なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '   ' }) }),
      makeParams(),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('名前は必須です');
  });

  test('正常時は更新結果を返す', async () => {
    const updated = { id: PLAYER_ID, name: '新名前' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: updated }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(updated);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(),
    );
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/players/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(403);
  });

  test('正常時は success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: [{ id: PLAYER_ID }], error: null }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(500);
  });
});

/**
 * 仕様（SPEC_01「選手管理 > アクティブ設定」）:
 * PATCH も isActive（boolean）を players.is_active に保存する．boolean 以外は 400．
 */
describe('PATCH /api/players/[id] のアクティブ設定', () => {
  async function patchWith(body: Record<string, unknown>) {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: PLAYER_ID } }] },
    });
    mockApiClient.current = client;
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify(body) }),
      makeParams(),
    );
    return { res, client };
  }

  test('isActive: false を送ると is_active=false で更新される', async () => {
    const { res, client } = await patchWith({ name: '山田', isActive: false });

    expect(res.status).toBe(200);
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload.is_active).toBe(false);
  });

  test('isActive: true を送ると is_active=true で更新される', async () => {
    const { res, client } = await patchWith({ isActive: true });

    expect(res.status).toBe(200);
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload.is_active).toBe(true);
  });

  test('isActive を送らなければ is_active は更新対象に含まれない', async () => {
    const { res, client } = await patchWith({ name: '山田' });

    expect(res.status).toBe(200);
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('is_active');
  });

  test.each([
    ['文字列 "false"', 'false'],
    ['null', null],
    ['数値 0', 0],
  ])('isActive が boolean 以外（%s）なら 400 を返し，更新しない', async (_label, value) => {
    const { res, client } = await patchWith({ name: '山田', isActive: value });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('アクティブの指定が不正です');
    expect(client.calls.players?.update ?? []).toHaveLength(0);
  });
});

/**
 * 仕様（今回合意）: PATCH の nameKana は trim → カタカナをひらがな化してから検証する．
 * ひらがな（ぁ〜ゖ・ゝゞ・ー）以外を含めば 400「よみはひらがなで入力してください」，
 * 空・空白のみは 400「よみは必須です」，最大文字数（20）超過は 400．nameKana を送らない更新は通る．
 */
describe('PATCH /api/players/[id] のよみ（ひらがな）の検証', () => {
  async function patchWith(body: Record<string, unknown>) {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: PLAYER_ID } }] },
    });
    mockApiClient.current = client;
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify(body) }),
      makeParams(),
    );
    return { res, client };
  }

  test.each([
    ['ひらがな', 'やまだ', 'やまだ'],
    ['長音符を含むひらがな', 'おーの', 'おーの'],
    ['踊り字', 'さゝき', 'さゝき'],
    ['カタカナ', 'ヤマダ', 'やまだ'],
    ['カタカナとひらがなの混在', 'ヤまだ', 'やまだ'],
    ['前後に空白（全角・半角）', '　 ヤマダ 　', 'やまだ'],
  ])('%s は name_kana にひらがなで保存する', async (_label, input, expected) => {
    const { res, client } = await patchWith({ nameKana: input });

    expect(res.status).toBe(200);
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload.name_kana).toBe(expected);
  });

  test.each([
    ['英字', 'yamada'],
    ['漢字', '山田'],
    ['半角カナ', 'ﾔﾏﾀﾞ'],
    ['途中の空白', 'やま だ'],
    ['中黒「・」', 'やまだ・たろう'],
  ])('%s を含むと 400「よみはひらがなで入力してください」で更新しない', async (_label, input) => {
    const { res, client } = await patchWith({ nameKana: input });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('よみはひらがなで入力してください');
    expect(client.calls.players?.update ?? []).toHaveLength(0);
  });

  test.each([
    ['空文字', ''],
    ['空白のみ', ' 　 '],
    ['null', null],
  ])('よみが %s なら 400「よみは必須です」で更新しない', async (_label, input) => {
    const { res, client } = await patchWith({ nameKana: input });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('よみは必須です');
    expect(client.calls.players?.update ?? []).toHaveLength(0);
  });

  test('よみが 20 文字なら更新でき，21 文字なら 400', async () => {
    const ok = await patchWith({ nameKana: 'あ'.repeat(20) });
    expect(ok.res.status).toBe(200);

    const ng = await patchWith({ nameKana: 'ア'.repeat(21) });
    expect(ng.res.status).toBe(400);
    expect((await ng.res.json()).error).toBe('よみは20文字以内で入力してください');
    expect(ng.client.calls.players?.update ?? []).toHaveLength(0);
  });

  test('nameKana を送らない更新は通り，name_kana は更新対象に含まれない', async () => {
    const { res, client } = await patchWith({ name: '山田', rank: 'B' });

    expect(res.status).toBe(200);
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('name_kana');
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）:
 * ID 指定の取得・更新・削除も対象かるた会（x-org-id）の org_id で絞り込む（RLS だけに頼らない）．
 * 別の会の行は存在を明かさないよう「見つからない」として 404 を返し，更新・削除で対象が 0 件のときも 404．
 */
describe('/api/players/[id] の対象かるた会による絞り込み', () => {
  const ORG_USER = createAuthUser({ orgId: 'org-A' });

  test('GET は id と x-org-id のかるた会で絞り込み，削除済みを除く', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { players: [{ data: { id: PLAYER_ID, org_id: 'org-A' } }] },
    });
    mockApiClient.current = client;

    const res = await GET(buildRequest(), makeParams(PLAYER_ID));

    expect(res.status).toBe(200);
    expect(client.calls.players.eq).toContainEqual(['id', PLAYER_ID]);
    expect(client.calls.players.eq).toContainEqual(['org_id', 'org-A']);
    expect(client.calls.players.is).toContainEqual(['deleted_at', null]);
  });

  test('GET で別の会の選手（絞り込みで 0 件）は 404「選手が見つかりません」', async () => {
    mockApiClient.current = createAuthedMockClient(ORG_USER, {
      tables: {
        players: [{ data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } }],
      },
    });

    const res = await GET(buildRequest(), makeParams(OTHER_ORG_PLAYER));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('選手が見つかりません');
  });

  test('PATCH は id と x-org-id のかるた会で絞り込んで更新する', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { players: [{ data: { id: PLAYER_ID, name: '新名前' } }] },
    });
    mockApiClient.current = client;

    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(PLAYER_ID),
    );

    expect(res.status).toBe(200);
    expect(client.calls.players.eq).toContainEqual(['id', PLAYER_ID]);
    expect(client.calls.players.eq).toContainEqual(['org_id', 'org-A']);
  });

  test('PATCH で更新対象が 0 件（別の会の選手・存在しない・削除済み）なら 404', async () => {
    mockApiClient.current = createAuthedMockClient(ORG_USER, {
      tables: { players: [{ data: null, error: null }] },
    });

    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(OTHER_ORG_PLAYER),
    );

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('選手が見つかりません');
  });

  test('DELETE は id と x-org-id のかるた会で絞り込んで論理削除する', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { players: [{ data: [{ id: PLAYER_ID }] }] },
    });
    mockApiClient.current = client;

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams(PLAYER_ID));

    expect(res.status).toBe(200);
    expect(client.calls.players.eq).toContainEqual(['id', PLAYER_ID]);
    expect(client.calls.players.eq).toContainEqual(['org_id', 'org-A']);
    // 論理削除（物理削除はしない）
    expect(client.calls.players.delete).toBeUndefined();
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(typeof payload.deleted_at).toBe('string');
  });

  test.each([
    ['空配列', []],
    ['null', null],
  ])('DELETE で削除対象が 0 件（%s）なら 404', async (_label, data) => {
    mockApiClient.current = createAuthedMockClient(ORG_USER, {
      tables: { players: [{ data, error: null }] },
    });

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams(OTHER_ORG_PLAYER));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('選手が見つかりません');
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: パスの ID が UUID の形でないときも 404（DB に問い合わせない）．
 */
describe('/api/players/[id] のパスの ID の形式', () => {
  test.each([
    ['GET', () => GET(buildRequest(), makeParams('not-a-uuid'))],
    ['PATCH', () => PATCH(buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }), makeParams('not-a-uuid'))],
    ['DELETE', () => DELETE(buildRequest({ method: 'DELETE' }), makeParams('not-a-uuid'))],
  ])('%s はパスの ID が UUID の形でなければ 404「選手が見つかりません」', async (_label, call) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: [{ id: PLAYER_ID }] }] },
    });
    mockApiClient.current = client;

    const res = await call();

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('選手が見つかりません');
    expect(client.calls.players).toBeUndefined();
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: 選手の区分 ID は対象かるた会のテンプレートの区分かを
 * 書き込みより前に検証し，違えば（UUID の形でない場合も含む）400「区分の指定が不正です」．
 * null・空のときは未設定として扱う．
 */
describe('PATCH /api/players/[id] の参照 ID（区分）の検証', () => {
  const INVALID = '区分の指定が不正です';

  function patch(body: Record<string, unknown>) {
    return PATCH(buildRequest({ method: 'PATCH', body: JSON.stringify(body) }), makeParams());
  }

  test('この会のテンプレートの区分なら更新し，grade_option_id に保存する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: TEMPLATE_ID } }],
        grade_options: [{ data: { id: GRADE_ID } }],
        players: [{ data: { id: PLAYER_ID } }],
      },
    });
    mockApiClient.current = client;

    const res = await patch({ gradeOptionId: GRADE_ID });

    expect(res.status).toBe(200);
    expect(client.calls.organizations.eq).toContainEqual(['id', USER.orgId]);
    expect(client.calls.grade_options.eq).toContainEqual(['id', GRADE_ID]);
    expect(client.calls.grade_options.eq).toContainEqual(['template_id', TEMPLATE_ID]);
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload.grade_option_id).toBe(GRADE_ID);
  });

  test('別の会のテンプレートの区分（この会のテンプレートで絞って 0 件）なら 400 で更新しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: TEMPLATE_ID } }],
        grade_options: [{ data: null }],
        players: [{ data: { id: PLAYER_ID } }],
      },
    });
    mockApiClient.current = client;

    const res = await patch({ gradeOptionId: OTHER_ORG_GRADE });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expect(client.calls.players).toBeUndefined();
  });

  test('テンプレート未設定の会で区分を指定すると 400 で更新しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: null } }],
        grade_options: [{ data: { id: GRADE_ID } }],
        players: [{ data: { id: PLAYER_ID } }],
      },
    });
    mockApiClient.current = client;

    const res = await patch({ gradeOptionId: GRADE_ID });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expect(client.calls.players).toBeUndefined();
  });

  test.each([
    ['UUID の形でない文字列', 'not-a-uuid'],
    ['数値', 1],
  ])('区分 ID が %s なら 400 で，区分の問い合わせも更新もしない', async (_label, gradeOptionId) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: PLAYER_ID } }] },
    });
    mockApiClient.current = client;

    const res = await patch({ gradeOptionId });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expect(client.calls.organizations).toBeUndefined();
    expect(client.calls.grade_options).toBeUndefined();
    expect(client.calls.players).toBeUndefined();
  });

  test.each([
    ['null', null],
    ['空文字', ''],
  ])('区分 ID が %s なら区分を問い合わせず，未設定（null）に更新する', async (_label, gradeOptionId) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: PLAYER_ID } }] },
    });
    mockApiClient.current = client;

    const res = await patch({ gradeOptionId });

    expect(res.status).toBe(200);
    expect(client.calls.organizations).toBeUndefined();
    expect(client.calls.grade_options).toBeUndefined();
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload.grade_option_id).toBeNull();
  });

  test('区分 ID を送らなければ区分を問い合わせず，grade_option_id も更新対象に含めない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: PLAYER_ID } }] },
    });
    mockApiClient.current = client;

    const res = await patch({ name: '山田' });

    expect(res.status).toBe(200);
    expect(client.calls.grade_options).toBeUndefined();
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('grade_option_id');
  });

  test.each([
    ['かるた会の取得', { organizations: [{ data: null, error: { message: 'fail' } }] }],
    [
      '区分の取得',
      {
        organizations: [{ data: { grade_template_id: TEMPLATE_ID } }],
        grade_options: [{ data: null, error: { message: 'fail' } }],
      },
    ],
  ])('%s でエラーなら 500 で更新しない', async (_label, tables) => {
    const client = createAuthedMockClient(USER, {
      tables: { ...tables, players: [{ data: { id: PLAYER_ID } }] },
    });
    mockApiClient.current = client;

    const res = await patch({ gradeOptionId: GRADE_ID });

    expect(res.status).toBe(500);
    expect(client.calls.players).toBeUndefined();
  });
});

/**
 * 仕様（SPEC_01「出欠」の「選手の操作の後の照合し直し」）:
 * - PATCH: 名前・読みの変更時に，変更前後の名前・読みと，その選手に当たっている回答を照合し直す
 * - DELETE: 削除した選手の名前・読みと，その選手に当たっていた回答を照合し直す
 * - service role（操作者付き）で書く．照合し直しに失敗しても選手の操作は成功
 */
describe('/api/players/[id] の出欠の照合し直し（Issue #208）', () => {
  const BEFORE = { name: '山田太郎', name_kana: 'やまだたろう' };
  const AFTER = { id: PLAYER_ID, name: '山田一郎', name_kana: 'やまだいちろう' };

  function patch(body: Record<string, unknown>) {
    return PATCH(buildRequest({ method: 'PATCH', body: JSON.stringify(body) }), makeParams());
  }

  test('PATCH で名前を変えると，変更前後の名前・読みとこの選手の ID で照合し直す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: BEFORE }, { data: AFTER }] },
    });

    const res = await patch({ name: '山田一郎' });

    expect(res.status).toBe(200);
    expect(vi.mocked(createAdminClient)).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: USER.id, operationId: expect.any(String) }),
    );
    expect(vi.mocked(rematchAttendanceResponses)).toHaveBeenCalledTimes(1);
    const [admin, orgId, names, playerId] = vi.mocked(rematchAttendanceResponses).mock.calls[0];
    expect(admin).toBe(mockAdminClient.current);
    expect(orgId).toBe(USER.orgId);
    expect(names).toEqual(expect.arrayContaining(['山田太郎', 'やまだたろう', '山田一郎', 'やまだいちろう']));
    expect(playerId).toBe(PLAYER_ID);
  });

  test('PATCH で読みだけを変えても照合し直す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: BEFORE }, { data: { ...AFTER, name: '山田太郎' } }] },
    });

    const res = await patch({ nameKana: 'やまだいちろう' });

    expect(res.status).toBe(200);
    expect(vi.mocked(rematchAttendanceResponses)).toHaveBeenCalledTimes(1);
    const names = vi.mocked(rematchAttendanceResponses).mock.calls[0][2];
    expect(names).toEqual(expect.arrayContaining(['やまだたろう', 'やまだいちろう']));
  });

  test('PATCH で名前・読みを変えないとき（級だけ等）は照合し直さない', async () => {
    mockApiClient.current = createAuthedMockClient(USER, { tables: { players: [{ data: AFTER }] } });

    const res = await patch({ rank: 'B' });

    expect(res.status).toBe(200);
    expect(vi.mocked(rematchAttendanceResponses)).not.toHaveBeenCalled();
  });

  test('PATCH で対象が無い（404）ときは照合し直さない', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null }, { data: null }] },
    });

    const res = await patch({ name: '山田一郎' });

    expect(res.status).toBe(404);
    expect(vi.mocked(rematchAttendanceResponses)).not.toHaveBeenCalled();
  });

  test('PATCH の照合し直しに失敗しても 200 で更新結果を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: BEFORE }, { data: AFTER }] },
    });
    vi.mocked(rematchAttendanceResponses).mockResolvedValueOnce({
      message: 'rematch failed',
    } as Awaited<ReturnType<typeof rematchAttendanceResponses>>);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await patch({ name: '山田一郎' });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(AFTER);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  test('DELETE の直後に，削除した選手の名前・読みとこの選手の ID で照合し直す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: [{ id: PLAYER_ID, ...BEFORE }] }] },
    });

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());

    expect(res.status).toBe(200);
    expect(vi.mocked(createAdminClient)).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: USER.id, operationId: expect.any(String) }),
    );
    const [admin, orgId, names, playerId] = vi.mocked(rematchAttendanceResponses).mock.calls[0];
    expect(admin).toBe(mockAdminClient.current);
    expect(orgId).toBe(USER.orgId);
    expect(names).toEqual(expect.arrayContaining(['山田太郎', 'やまだたろう']));
    expect(playerId).toBe(PLAYER_ID);
  });

  test('DELETE で対象が無い（404）ときは照合し直さない', async () => {
    mockApiClient.current = createAuthedMockClient(USER, { tables: { players: [{ data: [] }] } });

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());

    expect(res.status).toBe(404);
    expect(vi.mocked(rematchAttendanceResponses)).not.toHaveBeenCalled();
  });

  test('DELETE の照合し直しに失敗しても 200 で success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: [{ id: PLAYER_ID, ...BEFORE }] }] },
    });
    vi.mocked(rematchAttendanceResponses).mockResolvedValueOnce({
      message: 'rematch failed',
    } as Awaited<ReturnType<typeof rematchAttendanceResponses>>);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  test('viewer の DELETE は 403 で照合し直さない', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());

    expect(res.status).toBe(403);
    expect(vi.mocked(rematchAttendanceResponses)).not.toHaveBeenCalled();
  });
});

/**
 * 期待（入力検証）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」．
 * isGuest は boolean のみ（違えば 400「ゲストの指定が不正です」）．
 * guestOrgName は保存されるとき（isGuest=true か，isGuest 未指定で guestOrgName だけ指定）だけ検証する．
 * isGuest=false なら形を問わず捨て，guest_org_name は null にする．
 * 不正な入力では選手を update せず，出欠の照合し直しもしない
 */
describe('PATCH /api/players/[id] の入力検証', () => {
  function patch(raw: string): NextRequest {
    return buildRequest({ method: 'PATCH', body: raw });
  }

  /** 認証（memberships）以外のテーブルに触れず，照合し直しもしていない */
  function expectNoWrites(client: ReturnType<typeof createAuthedMockClient>) {
    expect(Object.keys(client.calls).filter((t) => t !== 'memberships')).toEqual([]);
    expect(rematchAttendanceResponses).not.toHaveBeenCalled();
  }

  function updatePayload(client: ReturnType<typeof createAuthedMockClient>) {
    expect(client.calls.players.update).toHaveLength(1);
    return client.calls.players.update[0][0] as Record<string, unknown>;
  }

  test.each([
    ['壊れた JSON', '{"name":'],
    ['null', 'null'],
    ['配列', '[{"name":"山田"}]'],
    ['数値', '1'],
  ])('ボディが %s なら 400 で更新しない', async (_label, raw) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PATCH(patch(raw), makeParams());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    expectNoWrites(client);
  });

  test.each([
    ['文字列の "true"', 'true'],
    ['数値の 1', 1],
    ['null', null],
  ])('isGuest が %s なら 400 で更新しない', async (_label, isGuest) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ isGuest })), makeParams());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('ゲストの指定が不正です');
    expectNoWrites(client);
  });

  test.each([
    ['isGuest=true', { isGuest: true }],
    ['isGuest 未指定', {}],
  ])('%s で guestOrgName が数値なら 400 で更新しない', async (_label, base) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ ...base, guestOrgName: 123 })), makeParams());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('所属かるた会の指定が不正です');
    expectNoWrites(client);
  });

  test.each([
    ['isGuest=true', { isGuest: true }],
    ['isGuest 未指定', {}],
  ])('%s で guestOrgName が 7 文字なら 400 で更新しない', async (_label, base) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ ...base, guestOrgName: 'あいうえおかき' })), makeParams());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('所属かるた会は6文字以内で入力してください');
    expectNoWrites(client);
  });

  test('isGuest=true なら is_guest と trim した guest_org_name を保存する', async () => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: PLAYER_ID } }] } });
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ isGuest: true, guestOrgName: '  あいうえおか  ' })), makeParams());
    expect(res.status).toBe(200);
    expect(updatePayload(client)).toMatchObject({ is_guest: true, guest_org_name: 'あいうえおか' });
  });

  test('isGuest=true で guestOrgName 未指定なら guest_org_name は null', async () => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: PLAYER_ID } }] } });
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ isGuest: true })), makeParams());
    expect(res.status).toBe(200);
    expect(updatePayload(client)).toMatchObject({ is_guest: true, guest_org_name: null });
  });

  test('isGuest 未指定で guestOrgName だけ指定なら guest_org_name だけ更新する（is_guest は変えない）', async () => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: PLAYER_ID } }] } });
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ guestOrgName: ' 他会 ' })), makeParams());
    expect(res.status).toBe(200);
    const payload = updatePayload(client);
    expect(payload.guest_org_name).toBe('他会');
    expect(payload).not.toHaveProperty('is_guest');
  });

  test.each([
    ['null', null],
    ['空白だけ', '   '],
  ])('isGuest 未指定で guestOrgName が %s なら guest_org_name を null にする', async (_label, guestOrgName) => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: PLAYER_ID } }] } });
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ guestOrgName })), makeParams());
    expect(res.status).toBe(200);
    const payload = updatePayload(client);
    expect(payload.guest_org_name).toBeNull();
    expect(payload).not.toHaveProperty('is_guest');
  });

  test.each([
    ['数値', 123],
    ['7 文字', 'あいうえおかき'],
    ['未指定', undefined],
  ])('isGuest=false なら guestOrgName が %s でも更新でき，guest_org_name は null', async (_label, guestOrgName) => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: PLAYER_ID } }] } });
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ isGuest: false, guestOrgName })), makeParams());
    expect(res.status).toBe(200);
    expect(updatePayload(client)).toMatchObject({ is_guest: false, guest_org_name: null });
  });

  test('isGuest も guestOrgName も未指定なら guest_org_name・is_guest に触れない', async () => {
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: { id: PLAYER_ID } }] } });
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ isActive: false })), makeParams());
    expect(res.status).toBe(200);
    const payload = updatePayload(client);
    expect(payload).toMatchObject({ is_active: false });
    expect(payload).not.toHaveProperty('is_guest');
    expect(payload).not.toHaveProperty('guest_org_name');
  });

  test.each([
    ['数値', 1],
    ['null', null],
    ['範囲外', 'G'],
  ])('rank が %s なら 400 で更新しない', async (_label, rank) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ rank })), makeParams());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('級が不正です');
    expectNoWrites(client);
  });

  test.each([
    ['数値', 123, '名前は必須です'],
    ['null', null, '名前は必須です'],
    ['空白だけ', '   ', '名前は必須です'],
    ['9 文字', 'あ'.repeat(9), '名前は8文字以内で入力してください'],
  ])('名前が %s なら 400 で更新しない', async (_label, name, message) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ name })), makeParams());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
    expectNoWrites(client);
  });

  test('名前は前後の空白を除いて 8 文字なら，除いた値で更新する', async () => {
    const saved = { id: PLAYER_ID, name: 'あ'.repeat(8), name_kana: 'あ' };
    const client = createAuthedMockClient(USER, { tables: { players: [{ data: saved }, { data: saved }] } });
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify({ name: `  ${'あ'.repeat(8)}  ` })), makeParams());
    expect(res.status).toBe(200);
    const payload = updatePayload(client);
    expect(payload.name).toBe('あ'.repeat(8));
    expect(payload).not.toHaveProperty('name_kana');
  });

  // 上の行ほど多くの項目が不正．先に検証する項目から 1 つずつ直すと，次の項目の文言に変わる
  // （アクティブをゲストより先に検証する点が登録（POST）と違う）
  const LAST_INVALID = { gradeOptionId: 'not-a-uuid' };
  const FROM_GUEST_ORG = { ...LAST_INVALID, isGuest: true, guestOrgName: 123 };
  const FROM_GUEST = { ...FROM_GUEST_ORG, isGuest: 'true' };
  const FROM_ACTIVE = { ...FROM_GUEST, isActive: 'true' };
  const FROM_RANK = { ...FROM_ACTIVE, rank: 'G' };
  const FROM_NAME_KANA = { ...FROM_RANK, nameKana: '漢字' };
  const FROM_NAME = { ...FROM_NAME_KANA, name: '' };
  const FROM_EXPECTED = { ...FROM_NAME, expected: 1 };

  test.each([
    ['expected', 'リクエストの形式が不正です', FROM_EXPECTED],
    ['名前', '名前は必須です', FROM_NAME],
    ['よみ', 'よみはひらがなで入力してください', FROM_NAME_KANA],
    ['級', '級が不正です', FROM_RANK],
    ['アクティブ', 'アクティブの指定が不正です', FROM_ACTIVE],
    ['ゲスト', 'ゲストの指定が不正です', FROM_GUEST],
    ['所属かるた会', '所属かるた会の指定が不正です', FROM_GUEST_ORG],
    ['区分', '区分の指定が不正です', LAST_INVALID],
  ])('%s 以降の項目がすべて不正なら，400「%s」だけを返す（検証の順）', async (_label, message, invalid) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PATCH(patch(JSON.stringify(invalid)), makeParams());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: message });
    expectNoWrites(client);
  });
});

/**
 * 仕様（Issue #258）: ボディの expected（編集を始めたときの値）から変えた項目だけを保存する．
 * その項目をほかの人が先に別の値で保存していたら，409 で何も書かず，ぶつかった項目と保存済みの値を返す．
 * 比較と更新の間にほかの保存が挟まっても上書きしない（UPDATE の条件に変更前の値を入れる）．
 */
describe('PATCH /api/players/[id] の保存の衝突（expected 付き）', () => {
  /** 編集を始めたときの保存済みの行 */
  const ROW = {
    id: PLAYER_ID,
    org_id: 'org-1',
    name: '山田',
    name_kana: 'やまだ',
    rank: 'C',
    grade_option_id: null,
    is_guest: true,
    is_active: true,
    guest_org_name: 'A会',
  };
  const EXPECTED = {
    name: '山田',
    nameKana: 'やまだ',
    rank: 'C',
    gradeOptionId: '',
    isGuest: true,
    isActive: true,
    guestOrgName: 'A会',
  };

  /**
   * 画面と同じく全項目と expected を送る
   * @param rows - players への問い合わせ（読む → 更新 → …）の応答を順に並べたもの
   */
  async function save(values: Record<string, unknown>, rows: unknown[], expected: unknown = EXPECTED) {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: rows.map((data) => ({ data })),
        organizations: [{ data: { grade_template_id: TEMPLATE_ID } }],
        grade_options: [{ data: { id: GRADE_ID } }],
      },
    });
    mockApiClient.current = client;
    const body = { ...EXPECTED, gradeOptionId: null, ...values, expected };
    const res = await PATCH(buildRequest({ method: 'PATCH', body: JSON.stringify(body) }), makeParams());
    return { res, client, updates: (client.calls.players?.update ?? []).map((args) => args[0]) };
  }

  test('変えた項目だけを更新し，UPDATE の条件に変更前の値・この会・未削除を付ける', async () => {
    const after = { ...ROW, name: '佐藤' };
    const { res, client, updates } = await save({ name: '佐藤' }, [ROW, after]);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(after);
    expect(updates).toEqual([{ name: '佐藤', updated_by: USER.id }]);
    expect(client.calls.players.eq).toContainEqual(['name', '山田']);
    expect(client.calls.players.eq.filter(([column]) => column === 'org_id')).toEqual([
      ['org_id', USER.orgId],
      ['org_id', USER.orgId],
    ]);
    expect(client.calls.players.is.filter(([column]) => column === 'deleted_at')).toHaveLength(2);
  });

  test('変更前の値が空（null）なら，UPDATE の条件は is null にする', async () => {
    const { res, client, updates } = await save({ gradeOptionId: GRADE_ID }, [ROW, { ...ROW, grade_option_id: GRADE_ID }]);
    expect(res.status).toBe(200);
    expect(updates).toEqual([{ grade_option_id: GRADE_ID, updated_by: USER.id }]);
    expect(client.calls.players.is).toContainEqual(['grade_option_id', null]);
  });

  test('変えていない項目をほかの人が変えていても，衝突にせず上書きもしない', async () => {
    const current = { ...ROW, rank: 'A', is_active: false, guest_org_name: 'B会' };
    const { res, updates } = await save({ name: '佐藤' }, [current, { ...current, name: '佐藤' }]);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: '佐藤', rank: 'A', is_active: false, guest_org_name: 'B会' });
    expect(updates).toEqual([{ name: '佐藤', updated_by: USER.id }]);
  });

  test.each([
    ['名前', { name: '佐藤' }, { name: '鈴木' }, { name: '鈴木' }],
    ['よみ', { nameKana: 'さとう' }, { name_kana: 'すずき' }, { nameKana: 'すずき' }],
    ['級', { rank: 'B' }, { rank: 'A' }, { rank: 'A' }],
    ['区分', { gradeOptionId: GRADE_ID }, { grade_option_id: OTHER_ORG_GRADE }, { gradeOptionId: OTHER_ORG_GRADE }],
    ['会名', { guestOrgName: 'B会' }, { guest_org_name: 'C会' }, { guestOrgName: 'C会' }],
    ['会名（消されていた）', { guestOrgName: 'B会' }, { guest_org_name: null }, { guestOrgName: null }],
  ])('変えた項目（%s）が先に別の値で保存されていたら 409 で，何も書かずに保存済みの値を返す', async (_label, mine, theirs, conflicts) => {
    const { res, updates } = await save(mine, [{ ...ROW, ...theirs }]);

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: EDIT_CONFLICT_MESSAGES.changedByOthers, conflicts });
    expect(updates).toEqual([]);
    expect(rematchAttendanceResponses).not.toHaveBeenCalled();
  });

  test('1 つでもぶつかれば，ぶつかっていない項目も書かない．知らせるのはぶつかった項目だけ', async () => {
    const { res, updates } = await save({ name: '佐藤', rank: 'B', isActive: false }, [{ ...ROW, rank: 'A' }]);
    expect(res.status).toBe(409);
    expect((await res.json()).conflicts).toEqual({ rank: 'A' });
    expect(updates).toEqual([]);
  });

  test('ほかの人が先に同じ値で保存していたら，衝突にも更新にもせず 200 を返す', async () => {
    const current = { ...ROW, name: '佐藤' };
    const { res, updates } = await save({ name: '佐藤' }, [current]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(current);
    expect(updates).toEqual([]);
  });

  test('何も変えずに保存したら，ほかの人の変更を戻さず今の値を返す', async () => {
    const current = { ...ROW, name: '鈴木', rank: 'A' };
    const { res, updates } = await save({}, [current]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(current);
    expect(updates).toEqual([]);
  });

  test('比較と更新の間に同じ項目が保存されたら，上書きせず 409 になる', async () => {
    // 読んだときは変わっていないが，UPDATE が条件に合わず 0 行 → 読み直すと変わっていた
    const { res, updates } = await save({ name: '佐藤' }, [ROW, null, { ...ROW, name: '鈴木' }]);
    expect(res.status).toBe(409);
    expect((await res.json()).conflicts).toEqual({ name: '鈴木' });
    expect(updates).toHaveLength(1);
  });

  test('比較と更新の間に削除されたら 404', async () => {
    const { res } = await save({ name: '佐藤' }, [ROW, null, null]);
    expect(res.status).toBe(404);
  });

  test('UPDATE が毎回すれ違うときも，保存できたことにせず 409 を返す', async () => {
    const { res } = await save({ name: '佐藤' }, [ROW, null, ROW, null, ROW, null, ROW, null]);
    expect(res.status).toBe(409);
  });

  describe('ゲストと会名', () => {
    test('会名を変える間にゲストから外されていたら，ゲスト・会名の両方の保存済みの値を返す', async () => {
      const { res, updates } = await save({ guestOrgName: 'B会' }, [{ ...ROW, is_guest: false, guest_org_name: null }]);
      expect(res.status).toBe(409);
      expect((await res.json()).conflicts).toEqual({ isGuest: false, guestOrgName: null });
      expect(updates).toEqual([]);
    });

    test('会名だけを変えるときも，UPDATE の条件にゲストであることを含める', async () => {
      const { res, client } = await save({ guestOrgName: 'B会' }, [ROW, { ...ROW, guest_org_name: 'B会' }]);
      expect(res.status).toBe(200);
      expect(client.calls.players.eq).toContainEqual(['is_guest', true]);
      expect(client.calls.players.eq).toContainEqual(['guest_org_name', 'A会']);
    });

    test('2 回目の保存（知らされた値を expected にする）では，ゲストに戻して自分の会名を保存する', async () => {
      const current = { ...ROW, is_guest: false, guest_org_name: null };
      const { res, updates } = await save(
        { guestOrgName: 'B会' },
        [current, { ...current, is_guest: true, guest_org_name: 'B会' }],
        { ...EXPECTED, isGuest: false, guestOrgName: '' },
      );
      expect(res.status).toBe(200);
      expect(updates).toEqual([{ is_guest: true, guest_org_name: 'B会', updated_by: USER.id }]);
    });

    test('ゲストでない選手の保存では，送られてきた会名は保存しない', async () => {
      const current = { ...ROW, is_guest: false, guest_org_name: null };
      const { res, updates } = await save({ isGuest: false, guestOrgName: 'B会' }, [current], {
        ...EXPECTED,
        isGuest: false,
        guestOrgName: '',
      });
      expect(res.status).toBe(200);
      expect(updates).toEqual([]);
    });

    test('ゲストを外す保存は会名も消すため，会名が変えられていたらぶつかる', async () => {
      const { res, updates } = await save({ isGuest: false }, [{ ...ROW, guest_org_name: 'C会' }]);
      expect(res.status).toBe(409);
      expect((await res.json()).conflicts).toEqual({ guestOrgName: 'C会' });
      expect(updates).toEqual([]);
    });
  });

  test.each([
    ['オブジェクトでない', 'x'],
    ['null', null],
    ['配列', []],
    ['文字列の項目が数値', { ...EXPECTED, name: 1 }],
    ['真偽値の項目が文字列', { ...EXPECTED, isGuest: 'true' }],
  ])('expected の形が不正（%s）なら 400 で，何も書かない', async (_label, expected) => {
    const { res, client } = await save({ name: '佐藤' }, [ROW], expected);
    expect(res.status).toBe(400);
    expect(client.calls.players).toBeUndefined();
  });

  test('読みがカタカナのままの選手も，ひらがなの expected と同じとみなす（UPDATE の条件は DB の値のまま）', async () => {
    const { res, client, updates } = await save({ nameKana: 'さとう' }, [
      { ...ROW, name_kana: 'ヤマダ' },
      { ...ROW, name_kana: 'さとう' },
    ]);
    expect(res.status).toBe(200);
    expect(updates).toEqual([{ name_kana: 'さとう', updated_by: USER.id }]);
    expect(client.calls.players.eq).toContainEqual(['name_kana', 'ヤマダ']);
  });

  test('名前が変わったときだけ，変更前後の名前で出欠を照合し直す', async () => {
    await save({ rank: 'B' }, [ROW, { ...ROW, rank: 'B' }]);
    expect(rematchAttendanceResponses).not.toHaveBeenCalled();

    await save({ name: '佐藤' }, [ROW, { ...ROW, name: '佐藤' }]);
    expect(rematchAttendanceResponses).toHaveBeenCalledTimes(1);
    const [, orgId, names, playerId] = vi.mocked(rematchAttendanceResponses).mock.calls[0];
    expect(orgId).toBe(USER.orgId);
    expect(playerId).toBe(PLAYER_ID);
    expect(names).toEqual(expect.arrayContaining(['山田', '佐藤', 'やまだ']));
  });

  test('読み取り・更新の DB エラーは 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const players of [
      [{ data: null, error: { message: 'fail' } }],
      [{ data: ROW }, { data: null, error: { message: 'fail' } }],
    ]) {
      mockApiClient.current = createAuthedMockClient(USER, { tables: { players } });
      const res = await PATCH(
        buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '佐藤', expected: EXPECTED }) }),
        makeParams(),
      );
      expect(res.status).toBe(500);
    }
    vi.mocked(console.error).mockRestore();
  });
});

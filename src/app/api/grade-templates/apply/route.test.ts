// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

import { makeRequest } from '@/test-utils/request';
import { GRADE_PRESETS } from '@/constants/grade';
import { API_MESSAGES } from '@/constants/messages';
import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { POST } from './route';

const USER = createAuthUser();
const MASTER = { ...USER, role: 'master' };
const PRESET_KEY = GRADE_PRESETS[0].key;

function buildRequest(body: unknown): NextRequest {
  return makeRequest('http://localhost/api/grade-templates/apply', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

const ORG_UPDATED = { data: [{ id: USER.orgId }], error: null };

describe('POST /api/grade-templates/apply', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(403);
  });

  // かるた会の設定変更は master 以上（SPEC_02「権限ごとの操作範囲」．Issue #163）．
  // 403 の前にテンプレートを作ると，紐付かない grade_templates が残る
  test('editor は 403 で，grade_templates を作成せず organizations も更新しない', async () => {
    const client = createAuthedMockClient({ ...USER, role: 'editor' }, {
      tables: {
        organizations: [{ data: { grade_template_id: null } }, ORG_UPDATED],
        grade_templates: [{ data: { id: 'new-t' } }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(403);
    expect(client.calls.grade_templates?.insert).toBeUndefined();
    expect(client.calls.grade_options?.insert).toBeUndefined();
    expect(client.calls.organizations?.update).toBeUndefined();
  });

  test('無効なプリセットなら 400', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER);
    const res = await POST(buildRequest({ presetKey: 'unknown-preset' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('無効なテンプレートです');
  });

  test.each(['master', 'admin'])('%s は適用でき，新テンプレート情報を返す（旧テンプレートなし）', async (role) => {
    const client = createAuthedMockClient({ ...USER, role }, {
      tables: {
        organizations: [
          { data: { grade_template_id: null } }, // 現在のテンプレート確認
          ORG_UPDATED, // 紐付け更新
        ],
        grade_templates: [{ data: { id: 'new-t' } }], // 新テンプレート作成
        grade_options: [{ data: null, error: null }], // options 挿入
        players: [{ data: null, error: null }], // grade_option_id NULL 化
      },
    });
    mockApiClient.current = client;
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.templateId).toBe('new-t');
    expect(body.name).toBe(GRADE_PRESETS[0].name);
    expect(client.calls.organizations.update[0][0]).toEqual({ grade_template_id: 'new-t' });
  });

  test('旧テンプレートありなら参照を外してから旧テンプレートを削除し，新テンプレートを紐付ける', async () => {
    const client = createAuthedMockClient(MASTER, {
      tables: {
        organizations: [
          { data: { grade_template_id: 'old-t' } },
          ORG_UPDATED, // 参照クリア
          ORG_UPDATED, // 紐付け
        ],
        grade_templates: [
          { data: null, error: null }, // 旧テンプレート削除
          { data: { id: 'new-t' } }, // 新テンプレート作成
        ],
        grade_options: [{ data: null, error: null }],
        players: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(200);
    expect(client.calls.organizations.update.map((args) => args[0])).toEqual([
      { grade_template_id: null },
      { grade_template_id: 'new-t' },
    ]);
  });

  test('organizations 取得エラー時は 500（定型文）', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
  });

  test('テンプレート作成失敗時は 500 で，本文は定型文（DB のエラー文を含まない）', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: {
        organizations: [{ data: { grade_template_id: null } }],
        grade_templates: [{ data: null, error: { message: 'create fail' } }],
      },
    });
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: API_MESSAGES.unexpectedError });
    expect(JSON.stringify(body)).not.toContain('create fail');
  });

  test('テンプレート作成で行が返らない場合も 500（定型文）', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: {
        organizations: [{ data: { grade_template_id: null } }],
        grade_templates: [{ data: null, error: null }],
      },
    });
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
  });

  test('旧テンプレートの参照クリアが 0 行更新なら 500 で，旧テンプレートを削除しない', async () => {
    const client = createAuthedMockClient(MASTER, {
      tables: {
        organizations: [
          { data: { grade_template_id: 'old-t' } },
          { data: [], error: null }, // 参照クリア（0 行）
        ],
        grade_templates: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
    expect(client.calls.grade_templates?.delete).toBeUndefined();
    expect(client.calls.grade_templates?.insert).toBeUndefined();
  });

  test('新テンプレートの紐付けが 0 行更新なら 500（定型文）で，選手の区分を初期化しない', async () => {
    const client = createAuthedMockClient(MASTER, {
      tables: {
        organizations: [
          { data: { grade_template_id: null } },
          { data: [], error: null }, // 紐付け（0 行）
        ],
        grade_templates: [{ data: { id: 'new-t' } }],
        grade_options: [{ data: null, error: null }],
        players: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
    expect(client.calls.players?.update).toBeUndefined();
  });

  test('旧テンプレート削除失敗時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: {
        organizations: [
          { data: { grade_template_id: 'old-t' } }, // 現在のテンプレート確認（旧あり）
          ORG_UPDATED, // 参照クリア（成功）
        ],
        grade_templates: [
          { data: null, error: { message: 'delete fail' } }, // 旧テンプレート削除（失敗）
          { data: { id: 'new-t' } }, // 新テンプレート作成（成功）
        ],
        grade_options: [{ data: null, error: null }], // options 挿入（成功）
        players: [{ data: null, error: null }], // NULL 化（成功）
      },
    });
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
  });

  test('選手の grade_option_id 初期化失敗時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: {
        organizations: [
          { data: { grade_template_id: null } }, // 現在のテンプレート確認
          ORG_UPDATED, // 紐付け更新（成功）
        ],
        grade_templates: [{ data: { id: 'new-t' } }], // 新テンプレート作成（成功）
        grade_options: [{ data: null, error: null }], // options 挿入（成功）
        players: [{ data: null, error: { message: 'players update fail' } }], // NULL 化（失敗）
      },
    });
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
  });
});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証・権限エラー（401・403）はボディの検証より先に返す
 */
describe('POST /api/grade-templates/apply のボディの形式', () => {
  function send(raw: string) {
    return POST(makeRequest('http://localhost/api/grade-templates/apply', { method: 'POST', body: raw }));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ presetKey: PRESET_KEY }])],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = createAuthedMockClient(MASTER);
    mockApiClient.current = client;

    const res = await send(raw);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    // 認証（memberships の読み取り）以外のテーブルに触れない
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('未認証なら 401，editor なら 403 を，壊れた JSON でも先に返す', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await send('{"a":')).status).toBe(401);

    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    expect((await send('{"a":')).status).toBe(403);
  });
});

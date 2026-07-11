import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

import { makeRequest } from '@/test-utils/request';
import { GRADE_PRESETS } from '@/constants/grade';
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

  test('無効なプリセットなら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(buildRequest({ presetKey: 'unknown-preset' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('無効なテンプレートです');
  });

  test('正常時は新テンプレート情報を返す（旧テンプレートなし）', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [
          { data: { grade_template_id: null } }, // 現在のテンプレート確認
          { data: null, error: null }, // 紐付け更新
        ],
        grade_templates: [{ data: { id: 'new-t' } }], // 新テンプレート作成
        grade_options: [{ data: null, error: null }], // options 挿入
        players: [{ data: null, error: null }], // grade_option_id NULL 化
      },
    });
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.templateId).toBe('new-t');
    expect(body.name).toBe(GRADE_PRESETS[0].name);
  });

  test('organizations 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(500);
  });

  test('テンプレート作成失敗時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: null } }],
        grade_templates: [{ data: null, error: { message: 'create fail' } }],
      },
    });
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(500);
  });

  test('旧テンプレート削除失敗時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [
          { data: { grade_template_id: 'old-t' } }, // 現在のテンプレート確認（旧あり）
          { data: null, error: null }, // 参照クリア（成功）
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
  });

  test('選手の grade_option_id 初期化失敗時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [
          { data: { grade_template_id: null } }, // 現在のテンプレート確認
          { data: null, error: null }, // 紐付け更新（成功）
        ],
        grade_templates: [{ data: { id: 'new-t' } }], // 新テンプレート作成（成功）
        grade_options: [{ data: null, error: null }], // options 挿入（成功）
        players: [{ data: null, error: { message: 'players update fail' } }], // NULL 化（失敗）
      },
    });
    const res = await POST(buildRequest({ presetKey: PRESET_KEY }));
    expect(res.status).toBe(500);
  });
});

// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';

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

import { GET, DELETE } from './route';

const USER = createAuthUser();
const MASTER = { ...USER, role: 'master' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/grade-templates', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET();
    expect(res.status).toBe(401);
  });

  test('テンプレート未設定なら null を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: { grade_template_id: null } }] },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toBeNull();
  });

  test('テンプレート情報を返す', async () => {
    const template = { id: 't1', name: '標準' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_templates: [{ data: template }],
      },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(template);
  });

  test('organizations 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET();
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/grade-templates', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE();
    expect(res.status).toBe(403);
  });

  // かるた会の設定変更は master 以上（SPEC_02「権限ごとの操作範囲」．Issue #163）
  test('editor は 403 で，organizations・grade_templates を変更しない', async () => {
    const client = createAuthedMockClient({ ...USER, role: 'editor' });
    mockApiClient.current = client;
    const res = await DELETE();
    expect(res.status).toBe(403);
    expect(client.calls.organizations?.update).toBeUndefined();
    expect(client.calls.grade_templates?.delete).toBeUndefined();
  });

  test.each(['master', 'admin'])('%s は削除でき，success を返す', async (role) => {
    const client = createAuthedMockClient({ ...USER, role }, {
      tables: {
        organizations: [
          { data: { grade_template_id: 't1' } }, // select
          { data: [{ id: USER.orgId }], error: null }, // update（参照外し）
        ],
        grade_templates: [{ data: null, error: null }], // delete
      },
    });
    mockApiClient.current = client;
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(client.calls.organizations.update[0][0]).toEqual({ grade_template_id: null });
    expect(client.calls.grade_templates.delete).toHaveLength(1);
    expect(client.calls.grade_templates.eq[0]).toEqual(['id', 't1']);
  });

  test('参照外し更新エラー時は 500 で，本文は定型文（DB のエラー文を含まない）', async () => {
    const client = createAuthedMockClient(MASTER, {
      tables: {
        organizations: [
          { data: { grade_template_id: 't1' } },
          { data: null, error: { message: 'update fail' } },
        ],
      },
    });
    mockApiClient.current = client;
    const res = await DELETE();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: API_MESSAGES.unexpectedError });
    expect(JSON.stringify(body)).not.toContain('update fail');
    expect(client.calls.grade_templates?.delete).toBeUndefined();
  });

  // RLS で弾かれると 0 行更新になる．反映されていないのに成功を返さず，テンプレートも消さない
  test('参照外しが 0 行更新なら 500（定型文）で，テンプレートを削除しない', async () => {
    const client = createAuthedMockClient(MASTER, {
      tables: {
        organizations: [
          { data: { grade_template_id: 't1' } },
          { data: [], error: null },
        ],
        grade_templates: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;
    const res = await DELETE();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
    expect(client.calls.grade_templates?.delete).toBeUndefined();
  });
});

// @vitest-environment node
import { describe, expect, test } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { fetchOrgGradeOptionIds, fetchUserOrganizations, isOrgGradeOption, updateOrganization } from './organization';

/**
 * 仕様（SPEC_02「マルチテナント」）: 選手の区分 ID は，対象かるた会のテンプレートの template_id で確かめる
 * （grade_options は org_id を持たない）．テンプレートが未設定の会では，どの区分もこの会のものではない．
 *
 * 仕様（SPEC_02「権限ごとの操作範囲」．Issue #163）:
 * organizations の更新が RLS で弾かれると Supabase はエラーを返さず 0 行更新になる．
 * 0 行だった場合も成功扱いにしない（呼び出し側の API は 500 を返す）．
 */
function asClient(mock: ReturnType<typeof createMockSupabaseClient>) {
  return mock as unknown as SupabaseClient<Database>;
}

describe('isOrgGradeOption', () => {
  test('この会のテンプレートの区分なら owned: true（会のテンプレートと区分 ID で絞り込む）', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [{ data: { id: 'g1' } }],
      },
    });

    const result = await isOrgGradeOption(asClient(mock), 'org-A', 'g1');

    expect(result).toEqual({ owned: true, error: null });
    expect(mock.calls.organizations.eq).toContainEqual(['id', 'org-A']);
    expect(mock.calls.grade_options.eq).toContainEqual(['id', 'g1']);
    expect(mock.calls.grade_options.eq).toContainEqual(['template_id', 't1']);
  });

  test('別の会のテンプレートの区分（絞り込みで 0 件）なら owned: false', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [{ data: null }],
      },
    });

    const result = await isOrgGradeOption(asClient(mock), 'org-A', 'other-org-grade');

    expect(result).toEqual({ owned: false, error: null });
  });

  test('テンプレート未設定の会では区分を問い合わせず owned: false', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { grade_template_id: null } }],
        grade_options: [{ data: { id: 'g1' } }],
      },
    });

    const result = await isOrgGradeOption(asClient(mock), 'org-A', 'g1');

    expect(result).toEqual({ owned: false, error: null });
    expect(mock.calls.grade_options).toBeUndefined();
  });

  test('かるた会の取得でエラーなら owned: false と error を返し，区分を問い合わせない', async () => {
    const mock = createMockSupabaseClient({
      tables: { organizations: [{ data: null, error: { message: 'org fail' } }] },
    });

    const result = await isOrgGradeOption(asClient(mock), 'org-A', 'g1');

    expect(result.owned).toBe(false);
    expect(result.error).toEqual({ message: 'org fail' });
    expect(mock.calls.grade_options).toBeUndefined();
  });

  test('区分の取得でエラーなら owned: false と error を返す', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [{ data: null, error: { message: 'grade fail' } }],
      },
    });

    const result = await isOrgGradeOption(asClient(mock), 'org-A', 'g1');

    expect(result.owned).toBe(false);
    expect(result.error).toEqual({ message: 'grade fail' });
  });
});

describe('fetchOrgGradeOptionIds', () => {
  test('この会のテンプレートで絞った区分の ID を返す', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [{ data: [{ id: 'g1' }, { id: 'g2' }] }],
      },
    });

    const result = await fetchOrgGradeOptionIds(asClient(mock), 'org-A');

    expect(result).toEqual({ gradeOptionIds: new Set(['g1', 'g2']), error: null });
    expect(mock.calls.organizations.eq).toContainEqual(['id', 'org-A']);
    expect(mock.calls.grade_options.eq).toEqual([['template_id', 't1']]);
  });

  test('テンプレート未設定の会では区分を問い合わせず，空を返す', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { grade_template_id: null } }],
        grade_options: [{ data: [{ id: 'g1' }] }],
      },
    });

    const result = await fetchOrgGradeOptionIds(asClient(mock), 'org-A');

    expect(result).toEqual({ gradeOptionIds: new Set(), error: null });
    expect(mock.calls.grade_options).toBeUndefined();
  });

  test.each([
    ['かるた会', { organizations: [{ data: null, error: { message: 'fail' } }] }],
    [
      '区分',
      {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [{ data: null, error: { message: 'fail' } }],
      },
    ],
  ])('%s の取得に失敗したら，空と error を返す', async (_label, tables) => {
    const mock = createMockSupabaseClient({ tables });

    const result = await fetchOrgGradeOptionIds(asClient(mock), 'org-A');

    expect(result).toEqual({ gradeOptionIds: new Set(), error: { message: 'fail' } });
  });
});

describe('updateOrganization', () => {
  test('指定したかるた会の行を指定値で更新し，1 行更新できれば error は null', async () => {
    const mock = createMockSupabaseClient({
      tables: { organizations: [{ data: [{ id: 'org-A' }], error: null }] },
    });

    const result = await updateOrganization(asClient(mock), 'org-A', { sort_order: ['rank', 'name', 'grade'] });

    expect(result.error).toBeNull();
    expect(mock.calls.organizations.update[0][0]).toEqual({ sort_order: ['rank', 'name', 'grade'] });
    expect(mock.calls.organizations.eq).toEqual([['id', 'org-A']]);
    // 更新件数を確認するため，更新した行を返させる
    expect(mock.calls.organizations.select).toEqual([['id']]);
  });

  test('0 行更新（空配列）なら error を返す', async () => {
    const mock = createMockSupabaseClient({
      tables: { organizations: [{ data: [], error: null }] },
    });

    const result = await updateOrganization(asClient(mock), 'org-A', { grade_template_id: null });

    expect(result.error).not.toBeNull();
    expect(typeof result.error?.message).toBe('string');
  });

  test('更新結果の data が null の場合も error を返す', async () => {
    const mock = createMockSupabaseClient({
      tables: { organizations: [{ data: null, error: null }] },
    });

    const result = await updateOrganization(asClient(mock), 'org-A', { grade_template_id: null });

    expect(result.error).not.toBeNull();
  });

  test('Supabase がエラーを返した場合はそのエラーを返す', async () => {
    const dbError = { message: 'permission denied for table organizations' };
    const mock = createMockSupabaseClient({
      tables: { organizations: [{ data: null, error: dbError }] },
    });

    const result = await updateOrganization(asClient(mock), 'org-A', { grade_template_id: 't1' });

    expect(result.error).toEqual(dbError);
  });
});

/**
 * 仕様（TECH_01「ツールの引数と結果」list_organizations，「ファイル配置」fetchUserOrganizations）:
 * 自分が所属するかるた会の ID・名前・自分の権限を返す（かるた会一覧 API と MCP で共通）．
 */
describe('fetchUserOrganizations', () => {
  test('ユーザー ID で所属を絞り込み，ID・名前・権限を返す（埋め込みが配列・単体のどちらでも名前を取る）', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        memberships: [
          {
            data: [
              { org_id: 'org-A', role: 'admin', organizations: { name: '会A' } },
              { org_id: 'org-B', role: 'viewer', organizations: [{ name: '会B' }] },
              { org_id: 'org-C', role: 'editor', organizations: null },
            ],
          },
        ],
      },
    });

    const result = await fetchUserOrganizations(asClient(mock), 'user-1');

    expect(result).toEqual({
      organizations: [
        { id: 'org-A', name: '会A', role: 'admin' },
        { id: 'org-B', name: '会B', role: 'viewer' },
        { id: 'org-C', name: '', role: 'editor' },
      ],
      error: null,
    });
    expect(mock.calls.memberships.eq).toContainEqual(['user_id', 'user-1']);
  });

  test('所属が無ければ空の一覧', async () => {
    const mock = createMockSupabaseClient({ tables: { memberships: [{ data: [] }] } });

    expect(await fetchUserOrganizations(asClient(mock), 'user-1')).toEqual({ organizations: [], error: null });
  });

  test('取得に失敗したら organizations は null でエラーを返す', async () => {
    const mock = createMockSupabaseClient({ tables: { memberships: [{ data: null, error: { message: 'fail' } }] } });

    expect(await fetchUserOrganizations(asClient(mock), 'user-1')).toEqual({
      organizations: null,
      error: { message: 'fail' },
    });
  });
});

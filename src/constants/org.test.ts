// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { ORG_ID_HEADER, ORGANIZATIONS_PATH, orgPath } from './org';

describe('org 定数', () => {
  test('ORG_ID_HEADER は x-org-id', () => {
    expect(ORG_ID_HEADER).toBe('x-org-id');
  });

  test('ORGANIZATIONS_PATH は /organizations', () => {
    expect(ORGANIZATIONS_PATH).toBe('/organizations');
  });
});

describe('orgPath', () => {
  test('subPath 省略時はかるた会トップ（/o/<id>）を返す', () => {
    expect(orgPath('abc')).toBe('/o/abc');
  });

  test('subPath を付けると org スコープのパスになる', () => {
    expect(orgPath('abc', '/matches')).toBe('/o/abc/matches');
  });

  test('ネストした subPath もそのまま連結される', () => {
    expect(orgPath('org-1', '/history/2026-03-15/1/edit')).toBe(
      '/o/org-1/history/2026-03-15/1/edit',
    );
  });

  test('異なる orgId ごとに独立したパスを生成する', () => {
    expect(orgPath('a', '/players')).toBe('/o/a/players');
    expect(orgPath('b', '/players')).toBe('/o/b/players');
  });
});

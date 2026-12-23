// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { playersApiPath } from './api';

describe('playersApiPath', () => {
  test('デフォルトは active=all', () => {
    expect(playersApiPath()).toBe('/api/players?sort_field=name&sort_order=asc&active=all');
  });

  test('active=active を指定できる', () => {
    expect(playersApiPath('active')).toBe('/api/players?sort_field=name&sort_order=asc&active=active');
  });

  test('includeDeleted: true なら include_deleted=1 を付ける', () => {
    expect(playersApiPath('all', { includeDeleted: true })).toBe(
      '/api/players?sort_field=name&sort_order=asc&active=all&include_deleted=1',
    );
    expect(playersApiPath('active', { includeDeleted: true })).toBe(
      '/api/players?sort_field=name&sort_order=asc&active=active&include_deleted=1',
    );
  });

  test('includeDeleted が false・未指定なら include_deleted を付けない', () => {
    expect(playersApiPath('all', { includeDeleted: false })).not.toContain('include_deleted');
    expect(playersApiPath('all', {})).not.toContain('include_deleted');
    expect(playersApiPath('active')).not.toContain('include_deleted');
  });
});

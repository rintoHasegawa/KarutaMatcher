import { describe, test, expect } from 'vitest';

import { playersApiPath } from './api';

describe('playersApiPath', () => {
  test('デフォルトは active=all', () => {
    expect(playersApiPath()).toBe('/api/players?sort_field=name&sort_order=asc&active=all');
  });

  test('active=active を指定できる', () => {
    expect(playersApiPath('active')).toBe('/api/players?sort_field=name&sort_order=asc&active=active');
  });
});

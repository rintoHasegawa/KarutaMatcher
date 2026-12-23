// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import { orgUrl } from './smoke-helpers.mjs';

// session.mjs は読み込み時に接続先を確かめるため，orgUrl が使う値だけの偽物に差し替える
vi.mock('./session.mjs', () => ({
  BASE_URL: 'http://localhost:3000',
  TEST_ORG_ID: 'test-org',
  createReporter: () => {},
  launchLoggedIn: () => {},
}));

describe('orgUrl', () => {
  test('orgId を渡すと，その会の URL を返す', () => {
    expect(orgUrl('/matches', 'other-org')).toBe('http://localhost:3000/o/other-org/matches');
  });

  test('orgId を省略すると TEST_ORG_ID の会の URL を返す', () => {
    expect(orgUrl('/matches')).toBe('http://localhost:3000/o/test-org/matches');
    expect(orgUrl()).toBe('http://localhost:3000/o/test-org');
  });
});

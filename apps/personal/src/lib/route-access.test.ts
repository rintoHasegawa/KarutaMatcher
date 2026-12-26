// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { isDecodablePath, redirectPathFor } from './route-access';

const SCREENS = ['/', '/trend', '/history', '/opponents', '/opponents/abc', '/settings'];
/** 未ログインでも開けるパス（仕様: ログイン・ログインの戻り先・プライバシーポリシー．API は 401 を自分で返す） */
const PUBLIC = ['/login', '/auth/callback', '/privacy', '/api/records'];

describe('redirectPathFor', () => {
  test.each([
    ...SCREENS,
    '/unknown',
    '/api/other',
    '/auth/other',
    '/login/x',
    '/privacy/x',
    '//evil.example',
  ])('未ログインで %s を開くとログイン画面へ送る', (pathname) => {
    expect(redirectPathFor(pathname, false)).toBe('/login');
  });

  test.each(PUBLIC)('未ログインでも %s は送らない', (pathname) => {
    expect(redirectPathFor(pathname, false)).toBeNull();
  });

  test('ログイン済みでログイン画面を開くと成績へ送る', () => {
    expect(redirectPathFor('/login', true)).toBe('/');
  });

  test.each([...SCREENS, '/privacy', '/auth/callback', '/api/records'])(
    'ログイン済みなら %s は送らない',
    (pathname) => {
      expect(redirectPathFor(pathname, true)).toBeNull();
    },
  );

  test.each([true, false])('送った先からさらに送られない（ログイン: %s）', (isLoggedIn) => {
    for (const pathname of [...SCREENS, ...PUBLIC, '/unknown']) {
      const destination = redirectPathFor(pathname, isLoggedIn);
      if (destination !== null) expect(redirectPathFor(destination, isLoggedIn)).toBeNull();
    }
  });
});

describe('isDecodablePath', () => {
  test.each(['/', '/opponents/abc', '/opponents/%E3%81%82', '/a%20b'])(
    '%s は読める',
    (pathname) => {
      expect(isDecodablePath(pathname)).toBe(true);
    },
  );

  test.each(['/%', '/opponents/%E0%A4%A', '/opponents/%zz', '/%ff'])(
    '%s は壊れている',
    (pathname) => {
      expect(isDecodablePath(pathname)).toBe(false);
    },
  );
});

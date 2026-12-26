// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { isScreenPath, opponentIdOf, opponentPath, ROUTES } from './routes';

describe('相手ごとの画面のパス', () => {
  test.each(['3f0c9a52-0000-4000-8000-000000000001', 'a/b', '日本 語', '100%', '..?x#y'])(
    'ID "%s" は，パスにして戻しても変わらない',
    (id) => {
      expect(opponentIdOf(opponentPath(id))).toBe(id);
    },
  );

  test.each(['/', '/opponents', '/opponents/', '/opponents/a/b', '/x/opponents/a'])(
    '%s は相手ごとの画面ではない',
    (pathname) => {
      expect(opponentIdOf(pathname)).toBeNull();
    },
  );

  test('% の書き方が壊れていても例外を投げず，どの相手とも一致しない', () => {
    expect(opponentIdOf('/opponents/%E0%A4%A')).toBe('');
  });
});

describe('isScreenPath（通信せずに切り替えられる画面）', () => {
  test.each(['/', '/trend', '/history', '/opponents', '/opponents/abc', '/settings'])(
    '%s は画面',
    (pathname) => {
      expect(isScreenPath(pathname)).toBe(true);
    },
  );

  test.each([ROUTES.login, ROUTES.privacy, ROUTES.authCallback, '/api/records', '/unknown', ''])(
    '%s は画面ではない',
    (pathname) => {
      expect(isScreenPath(pathname)).toBe(false);
    },
  );
});

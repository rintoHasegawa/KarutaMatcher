// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

const { redirectMock } = vi.hoisted(() => ({
  redirectMock: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: redirectMock,
}));

import SignupPage from './page';

/**
 * /signup（旧オンボーディング入口）．
 * 仕様（Issue #242）: トップページから「新規登録」ボタンを消しても，/signup に直接アクセスしたときの
 * 挙動は従来どおり，かるた会一覧（/organizations）へリダイレクトする．
 */
describe('SignupPage', () => {
  beforeEach(() => {
    redirectMock.mockReset();
  });

  test('/organizations へリダイレクトする', () => {
    SignupPage();

    expect(redirectMock).toHaveBeenCalledTimes(1);
    expect(redirectMock).toHaveBeenCalledWith('/organizations');
  });
});

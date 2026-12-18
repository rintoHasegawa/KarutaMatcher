import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// useSearchParams を差し替える（redirectTo / error を制御する）
const mockSearchParams = vi.hoisted(() => ({
  current: new URLSearchParams(),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams.current,
}));

// Supabase ブラウザクライアントをモックする
const mockAuth = vi.hoisted(() => ({
  signInWithOAuth: vi.fn(),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: mockAuth }),
}));

import LoginPage from './page';

const ORIGIN = window.location.origin;

beforeEach(() => {
  vi.clearAllMocks();
  mockSearchParams.current = new URLSearchParams();
  mockAuth.signInWithOAuth.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LoginPage', () => {
  test('Google ボタンのみが表示され、メール・パスワード入力は存在しない', () => {
    render(<LoginPage />);

    expect(
      screen.getByRole('button', { name: /Google で続ける/ }),
    ).toBeInTheDocument();
    // 認証は Google OAuth のみ（マジックリンク・パスワードは廃止）
    expect(screen.queryByLabelText('メールアドレス')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('パスワード')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /ログインリンク/ }),
    ).not.toBeInTheDocument();
  });

  test('Google ボタン押下で signInWithOAuth(provider:google) が callback の redirectTo 付きで呼ばれる', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.click(screen.getByRole('button', { name: /Google で続ける/ }));

    expect(mockAuth.signInWithOAuth).toHaveBeenCalledTimes(1);
    // 既定の遷移先は複数かるた会対応でハブ（/organizations）に変更
    expect(mockAuth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        redirectTo: `${ORIGIN}/auth/callback?redirectTo=${encodeURIComponent('/organizations')}`,
      },
    });
  });

  test('redirectTo クエリがあれば callback URL に引き継がれる', async () => {
    mockSearchParams.current = new URLSearchParams({ redirectTo: '/players' });
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.click(screen.getByRole('button', { name: /Google で続ける/ }));

    expect(mockAuth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        redirectTo: `${ORIGIN}/auth/callback?redirectTo=${encodeURIComponent('/players')}`,
      },
    });
  });

  test('Google OAuth 開始に失敗するとエラーメッセージを表示する', async () => {
    mockAuth.signInWithOAuth.mockResolvedValue({
      error: { message: 'oauth failed' },
    });
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.click(screen.getByRole('button', { name: /Google で続ける/ }));

    expect(
      await screen.findByText(/Google ログインを開始できませんでした/),
    ).toBeInTheDocument();
  });

  test('プライバシーポリシー（/privacy）へのリンクが表示される', () => {
    render(<LoginPage />);

    const link = screen.getByRole('link', { name: 'プライバシーポリシー' });
    expect(link).toHaveAttribute('href', '/privacy');
  });

  test('使い方ガイド（/help）へのリンクが表示される（Issue #189）', () => {
    render(<LoginPage />);

    const link = screen.getByRole('link', { name: '使い方ガイド' });
    expect(link).toHaveAttribute('href', '/help');
  });

  test('「使い方ガイド」はプライバシーポリシーより前に並ぶ', () => {
    render(<LoginPage />);

    const help = screen.getByRole('link', { name: '使い方ガイド' });
    const privacy = screen.getByRole('link', { name: 'プライバシーポリシー' });
    expect(
      help.compareDocumentPosition(privacy) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test('?error=auth 付きで来た場合は初期エラーメッセージを表示する', async () => {
    mockSearchParams.current = new URLSearchParams({ error: 'auth' });
    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByText(/ログインに失敗しました/)).toBeInTheDocument();
    });
  });

  // 仕様: SPEC_02「ログイン後の戻り先（redirectTo）」（Issue #265．オープンリダイレクト対策）
  describe('callback へ引き継ぐ redirectTo はアプリ内のパスに限る', () => {
    test('クエリ付きのアプリ内パスはそのまま引き継がれる', async () => {
      const value = '/oauth/consent?authorization_id=abc';
      mockSearchParams.current = new URLSearchParams({ redirectTo: value });
      const user = userEvent.setup();
      render(<LoginPage />);

      await user.click(screen.getByRole('button', { name: /Google で続ける/ }));

      expect(mockAuth.signInWithOAuth).toHaveBeenCalledWith({
        provider: 'google',
        options: {
          redirectTo: `${ORIGIN}/auth/callback?redirectTo=${encodeURIComponent(value)}`,
        },
      });
    });

    test.each([
      ['@evil.example'],
      ['.evil.example'],
      ['//evil.example'],
      ['/\\evil.example'],
      ['https://evil.example'],
      ['%2F%2Fevil.example'],
      ['/\t/evil.example'],
      ['/\n/evil.example'],
    ])('不正な redirectTo %j は /organizations に置き換えて引き継ぐ', async (value) => {
      mockSearchParams.current = new URLSearchParams({ redirectTo: value });
      const user = userEvent.setup();
      render(<LoginPage />);

      await user.click(screen.getByRole('button', { name: /Google で続ける/ }));

      expect(mockAuth.signInWithOAuth).toHaveBeenCalledTimes(1);
      const options = mockAuth.signInWithOAuth.mock.calls[0][0].options;
      const callbackUrl = new URL(options.redirectTo);
      expect(callbackUrl.origin).toBe(ORIGIN);
      expect(callbackUrl.pathname).toBe('/auth/callback');
      expect(callbackUrl.searchParams.get('redirectTo')).toBe('/organizations');
    });
  });
});

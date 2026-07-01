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
  signInWithOtp: vi.fn(),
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
  mockAuth.signInWithOtp.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LoginPage', () => {
  test('Google ボタンとメール入力の両方が表示される', () => {
    render(<LoginPage />);

    expect(
      screen.getByRole('button', { name: /Google で続ける/ }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('メールアドレス')).toBeInTheDocument();
    // パスワード入力は廃止されている
    expect(screen.queryByLabelText('パスワード')).not.toBeInTheDocument();
  });

  test('Google ボタン押下で signInWithOAuth(provider:google) が callback の redirectTo 付きで呼ばれる', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.click(screen.getByRole('button', { name: /Google で続ける/ }));

    expect(mockAuth.signInWithOAuth).toHaveBeenCalledTimes(1);
    expect(mockAuth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        redirectTo: `${ORIGIN}/auth/callback?redirectTo=${encodeURIComponent('/matches')}`,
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

  test('マジックリンク送信で signInWithOtp が email・emailRedirectTo・shouldCreateUser:true 付きで呼ばれる', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.type(screen.getByLabelText('メールアドレス'), 'taro@example.com');
    await user.click(
      screen.getByRole('button', { name: 'ログインリンクをメールで送る' }),
    );

    expect(mockAuth.signInWithOtp).toHaveBeenCalledTimes(1);
    expect(mockAuth.signInWithOtp).toHaveBeenCalledWith({
      email: 'taro@example.com',
      options: {
        emailRedirectTo: `${ORIGIN}/auth/callback?redirectTo=${encodeURIComponent('/matches')}`,
        shouldCreateUser: true,
      },
    });
  });

  test('マジックリンク送信成功後は確認メッセージに切り替わる', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.type(screen.getByLabelText('メールアドレス'), 'taro@example.com');
    await user.click(
      screen.getByRole('button', { name: 'ログインリンクをメールで送る' }),
    );

    expect(
      await screen.findByText(/ログインリンクをメールに送信しました/),
    ).toBeInTheDocument();
    // フォームは非表示になり、メール入力欄は消える
    expect(screen.queryByLabelText('メールアドレス')).not.toBeInTheDocument();
  });

  test('マジックリンク送信に失敗するとエラーを表示し、確認メッセージは出さない', async () => {
    mockAuth.signInWithOtp.mockResolvedValue({
      error: { message: 'otp failed' },
    });
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.type(screen.getByLabelText('メールアドレス'), 'taro@example.com');
    await user.click(
      screen.getByRole('button', { name: 'ログインリンクをメールで送る' }),
    );

    expect(
      await screen.findByText(/ログインリンクの送信に失敗しました/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/ログインリンクをメールに送信しました/),
    ).not.toBeInTheDocument();
  });

  test('?error=auth 付きで来た場合は初期エラーメッセージを表示する', async () => {
    mockSearchParams.current = new URLSearchParams({ error: 'auth' });
    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByText(/ログインに失敗しました/)).toBeInTheDocument();
    });
  });
});

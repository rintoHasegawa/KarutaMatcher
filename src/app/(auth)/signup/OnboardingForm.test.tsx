import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ORG_NAME_MAX_LENGTH } from '@/constants/organization';

// useRouter を差し替える
const mockRouter = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}));

// Supabase ブラウザクライアントをモックする（signOut を検証する）
const mockAuth = vi.hoisted(() => ({
  signOut: vi.fn(),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: mockAuth }),
}));

import { OnboardingForm } from './OnboardingForm';

function okRes(data: unknown = { success: true }) {
  return { ok: true, json: async () => data };
}

function errRes(status: number, data: unknown) {
  return { ok: false, status, json: async () => data };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn());
  mockAuth.signOut.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OnboardingForm', () => {
  test('かるた会名を入力して送信すると POST /api/auth/signup に { orgName } が送られる', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes());
    const user = userEvent.setup();
    render(<OnboardingForm />);

    await user.type(screen.getByLabelText('かるた会名'), '東京かるた会');
    await user.click(
      screen.getByRole('button', { name: 'かるた会を作成する' }),
    );

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('/api/auth/signup');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ orgName: '東京かるた会' });
  });

  test('送信前に前後空白を trim して送る', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes());
    const user = userEvent.setup();
    render(<OnboardingForm />);

    await user.type(screen.getByLabelText('かるた会名'), '  東京会  ');
    await user.click(
      screen.getByRole('button', { name: 'かるた会を作成する' }),
    );

    const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(init.body)).toEqual({ orgName: '東京会' });
  });

  test('成功時は /matches へ遷移する', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes());
    const user = userEvent.setup();
    render(<OnboardingForm />);

    await user.type(screen.getByLabelText('かるた会名'), '東京かるた会');
    await user.click(
      screen.getByRole('button', { name: 'かるた会を作成する' }),
    );

    expect(mockRouter.push).toHaveBeenCalledWith('/matches');
  });

  test('API がエラーを返すとエラーメッセージを表示し遷移しない', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      errRes(409, { error: '既にかるた会に所属しています' }),
    );
    const user = userEvent.setup();
    render(<OnboardingForm />);

    await user.type(screen.getByLabelText('かるた会名'), '東京かるた会');
    await user.click(
      screen.getByRole('button', { name: 'かるた会を作成する' }),
    );

    expect(
      await screen.findByText('既にかるた会に所属しています'),
    ).toBeInTheDocument();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  test('通信例外時はエラーメッセージを表示する', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('network'),
    );
    const user = userEvent.setup();
    render(<OnboardingForm />);

    await user.type(screen.getByLabelText('かるた会名'), '東京かるた会');
    await user.click(
      screen.getByRole('button', { name: 'かるた会を作成する' }),
    );

    expect(await screen.findByText(/通信に失敗しました/)).toBeInTheDocument();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  test('最大文字数を超える入力はクライアント側で弾き API を呼ばない', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes());
    const user = userEvent.setup();
    render(<OnboardingForm />);

    const input = screen.getByLabelText('かるた会名');
    // maxLength 属性を外して超過入力を直接発生させる
    input.removeAttribute('maxlength');
    await user.type(input, 'あ'.repeat(ORG_NAME_MAX_LENGTH + 1));
    await user.click(
      screen.getByRole('button', { name: 'かるた会を作成する' }),
    );

    expect(
      await screen.findByText(
        `かるた会名は${ORG_NAME_MAX_LENGTH}文字以内で入力してください`,
      ),
    ).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  test('「別のアカウントでログイン」ボタンが表示される', () => {
    render(<OnboardingForm />);

    expect(
      screen.getByRole('button', { name: '別のアカウントでログイン' }),
    ).toBeInTheDocument();
  });

  test('別アカウントログインを押すと signOut → /login へ遷移し refresh する', async () => {
    const user = userEvent.setup();
    render(<OnboardingForm />);

    await user.click(
      screen.getByRole('button', { name: '別のアカウントでログイン' }),
    );

    expect(mockAuth.signOut).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(mockRouter.push).toHaveBeenCalledWith('/login');
    });
    expect(mockRouter.refresh).toHaveBeenCalled();
    // 副次動作のため作成 API は呼ばない
    expect(fetch).not.toHaveBeenCalled();
  });

  test('signOut 完了前は /login へ遷移しない（signOut を待ってから遷移する）', async () => {
    let resolveSignOut: (value: { error: null }) => void = () => {};
    mockAuth.signOut.mockReturnValue(
      new Promise<{ error: null }>((resolve) => {
        resolveSignOut = resolve;
      }),
    );
    const user = userEvent.setup();
    render(<OnboardingForm />);

    await user.click(
      screen.getByRole('button', { name: '別のアカウントでログイン' }),
    );

    expect(mockAuth.signOut).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).not.toHaveBeenCalled();

    resolveSignOut({ error: null });
    await waitFor(() => {
      expect(mockRouter.push).toHaveBeenCalledWith('/login');
    });
  });

  test('ログアウト処理中は「かるた会を作成する」ボタンが無効になる', async () => {
    // signOut を保留させ、処理中状態を作る
    mockAuth.signOut.mockReturnValue(new Promise<{ error: null }>(() => {}));
    const user = userEvent.setup();
    render(<OnboardingForm />);

    const createButton = screen.getByRole('button', {
      name: 'かるた会を作成する',
    });
    expect(createButton).not.toBeDisabled();

    await user.click(
      screen.getByRole('button', { name: '別のアカウントでログイン' }),
    );

    // signingOut=true の間は作成ボタンも無効化される
    await waitFor(() => {
      expect(createButton).toBeDisabled();
    });
    expect(
      screen.getByRole('button', { name: 'ログアウト中...' }),
    ).toBeDisabled();
  });
});

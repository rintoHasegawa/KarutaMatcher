import '@testing-library/jest-dom/vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUTH_MESSAGES } from '@/constants/messages';

import { GoogleLoginButton } from './GoogleLoginButton';
import { LoadErrorNotice } from './LoadErrorNotice';
import { NotLinkedNotice } from './NotLinkedNotice';

const signInWithOAuth = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signInWithOAuth } }) }));

const fetchMock = vi.fn<typeof fetch>();
const reload = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  reload.mockReset();
  signInWithOAuth.mockReset().mockResolvedValue({ error: null });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', { reload, origin: 'https://personal.example' });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const click = (name: string) => userEvent.click(screen.getByRole('button', { name }));

describe('選手が未設定の人への案内', () => {
  test('マスターに設定を頼むよう案内し，参加している会の名前を出す', () => {
    render(<NotLinkedNotice clubNames={['A会', 'B会']} />);

    expect(screen.getByRole('main')).toHaveTextContent('マスター');
    expect(screen.getByRole('main')).toHaveTextContent('「メンバー」画面');
    const clubs = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(clubs.map((club) => club.textContent)).toEqual(['A会', 'B会']);
    expect(screen.getByRole('button', { name: 'ログアウト' })).toBeEnabled();
  });

  test('どの会にも参加していない人には，招待を頼むよう案内する', () => {
    render(<NotLinkedNotice clubNames={[]} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('参加していません');
    expect(screen.getByRole('main')).toHaveTextContent('招待');
  });

  test('設定されたかを確かめるボタンは，サーバーから応答があればページを読み直す', async () => {
    fetchMock.mockResolvedValue(Response.json({ status: 'not-linked', clubNames: ['A会'] }));
    render(<NotLinkedNotice clubNames={['A会']} />);
    await click('設定してもらったので確認する');
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('読み込めなかったときの画面', () => {
  test('まだ読めなければ，案内を残したまま知らせて，もう一度押せる', async () => {
    fetchMock.mockImplementation(async () => Response.json({ status: 'error' }, { status: 503 }));
    render(<LoadErrorNotice />);
    await click('もう一度読み込む');

    expect(await screen.findByText(AUTH_MESSAGES.networkError)).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'もう一度読み込む' })).toBeEnabled();
  });

  test('読めるようになっていたら，ページを読み直す', async () => {
    fetchMock.mockResolvedValue(Response.json({ status: 'ok', records: {} }));
    render(<LoadErrorNotice />);
    await click('もう一度読み込む');
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('Google ログイン', () => {
  test('今開いているアドレスのログインの戻り先を渡す', async () => {
    render(<GoogleLoginButton />);
    await click('Google で続ける');
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: 'https://personal.example/auth/callback' },
    });
  });

  test.each([
    ['エラーが返った', () => signInWithOAuth.mockResolvedValue({ error: new Error('failed') })],
    ['通信に失敗した', () => signInWithOAuth.mockRejectedValue(new TypeError('Failed to fetch'))],
  ])('%sら，知らせてもう一度押せる', async (_label, fail) => {
    fail();
    render(<GoogleLoginButton />);
    await click('Google で続ける');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Google で続ける' })).toBeEnabled();
  });
});

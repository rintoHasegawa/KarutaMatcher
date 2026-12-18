import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUTH_MESSAGES } from '@/constants/messages';

const push = vi.fn();
const refresh = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh, replace: vi.fn() }),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut: async () => ({ error: null }) } }),
}));

import { OrganizationsHub } from './OrganizationsHub';

/**
 * 仕様（SPEC_01「フォーム送信の二重送信防止」/ Issue #95）:
 * かるた会の作成は，同一ティックの 2 連打・120ms 間隔の連打・Enter キー連打のいずれでも
 * POST が 1 回しか飛ばない．失敗時（res.ok が false・通信エラー）は再送信できる状態に戻る．
 * 成功して遷移する経路では作成中を解除しない．
 */

const ORGS_PATH = '/api/organizations';

function okRes(data: unknown) {
  return { ok: true, json: async () => data };
}

function ngRes(data: unknown = { error: 'かるた会を作成できませんでした' }) {
  return { ok: false, status: 500, json: async () => data };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/**
 * 所属一覧 GET は空配列，POST は引数どおりに応答する fetch モックを用意する
 * @param postResponse - POST に返すもの（Promise・関数を渡すと保留・通信エラーを再現できる）
 */
function setupFetch(postResponse: unknown = okRes({ id: 'new-org' })) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (String(url) === ORGS_PATH && init?.method === 'POST') {
      const value = typeof postResponse === 'function' ? postResponse() : postResponse;
      return value instanceof Promise ? value : Promise.resolve(value);
    }
    return Promise.resolve(okRes([]));
  });
  return fetchMock;
}

function postCount() {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url) === ORGS_PATH && (init as RequestInit | undefined)?.method === 'POST',
  ).length;
}

function nameInput() {
  return screen.getByLabelText('かるた会名');
}

function submitButton() {
  return screen.getByRole('button', { name: /かるた会を作成する|作成中/ });
}

function formElement() {
  const form = submitButton().closest('form');
  if (!form) throw new Error('form が見つかりません');
  return form;
}

/** ブラウザの submit と同じイベントを発火する（ボタンの disabled を経由しない経路） */
function dispatchSubmit(form: HTMLFormElement) {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

async function renderHub(user: ReturnType<typeof userEvent.setup>) {
  render(<OrganizationsHub />);
  await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());
  await user.type(nameInput(), '東京かるた会');
}

describe('OrganizationsHub: かるた会作成の二重送信防止', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    push.mockClear();
    refresh.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('作成すると POST が 1 回飛び，作成したかるた会へ遷移する', async () => {
    setupFetch(okRes({ id: 'new-org' }));
    const user = userEvent.setup();
    await renderHub(user);

    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith('/o/new-org/matches'));
    expect(postCount()).toBe(1);
    const postInit = (fetch as ReturnType<typeof vi.fn>).mock.calls.find(
      ([url, init]) => String(url) === ORGS_PATH && (init as RequestInit | undefined)?.method === 'POST',
    )![1] as RequestInit;
    expect(JSON.parse(String(postInit.body))).toEqual({ orgName: '東京かるた会' });
  });

  test('同一ティックで submit が 2 回発火しても POST は 1 回だけ', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    const user = userEvent.setup();
    await renderHub(user);

    const form = formElement();
    await act(async () => {
      dispatchSubmit(form);
      dispatchSubmit(form);
    });

    expect(postCount()).toBe(1);

    await act(async () => {
      pending.resolve(okRes({ id: 'new-org' }));
      await pending.promise;
    });
    expect(push).toHaveBeenCalledTimes(1);
  });

  test('120ms 間隔の連打でも POST は 1 回だけ', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    const user = userEvent.setup();
    await renderHub(user);

    const form = formElement();
    await act(async () => {
      dispatchSubmit(form);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    await act(async () => {
      dispatchSubmit(form);
    });

    expect(postCount()).toBe(1);
  });

  test('入力欄での Enter キー連打でも POST は 1 回だけ', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    const user = userEvent.setup();
    await renderHub(user);

    await user.type(nameInput(), '{Enter}{Enter}{Enter}');

    expect(postCount()).toBe(1);
  });

  test('作成中はボタンが無効化され「作成中...」になる', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    const user = userEvent.setup();
    await renderHub(user);

    await user.click(submitButton());

    expect(screen.getByRole('button', { name: '作成中...' })).toBeDisabled();
    await user.click(submitButton());
    expect(postCount()).toBe(1);
  });

  test('成功して遷移待ちの間に submit が再発火しても POST は増えず，ボタンは無効のまま', async () => {
    setupFetch(okRes({ id: 'new-org' }));
    const user = userEvent.setup();
    await renderHub(user);

    await user.click(submitButton());
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));

    await act(async () => {
      dispatchSubmit(formElement());
    });

    expect(postCount()).toBe(1);
    expect(push).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '作成中...' })).toBeDisabled();
  });

  test('API がエラーを返すと遷移せずエラーを表示し，再送信できる状態に戻る', async () => {
    setupFetch(ngRes({ error: 'かるた会を作成できませんでした' }));
    const user = userEvent.setup();
    await renderHub(user);

    await user.click(submitButton());

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'かるた会を作成する' })).toBeEnabled(),
    );
    expect(screen.getByText('かるた会を作成できませんでした')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    setupFetch(okRes({ id: 'new-org' }));
    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith('/o/new-org/matches'));
    expect(postCount()).toBe(2);
  });

  test('通信エラー（fetch が reject）でも遷移せず，再送信できる状態に戻る', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    setupFetch(() => Promise.reject(new Error('network down')));
    const user = userEvent.setup();
    await renderHub(user);

    await user.click(submitButton());

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'かるた会を作成する' })).toBeEnabled(),
    );
    expect(screen.getByText(AUTH_MESSAGES.networkError)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalled();

    setupFetch(okRes({ id: 'new-org' }));
    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith('/o/new-org/matches'));
    expect(postCount()).toBe(2);
  });
});

describe('OrganizationsHub: ヘルプへのリンク（Issue #189）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setupFetch();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('/help を指す「ヘルプ」リンクがあり，「ログアウト」の左（前）に並ぶ', async () => {
    render(<OrganizationsHub />);
    await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());

    const help = screen.getByRole('link', { name: 'ヘルプ' });
    expect(help).toHaveAttribute('href', '/help');
    const logout = screen.getByRole('button', { name: 'ログアウト' });
    expect(
      help.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

// TECH_01「AI 連携の管理画面（/ai-connections）」: かるた会一覧の右上の「AI 連携」．MCP が有効なときだけ出す
describe('OrganizationsHub: AI 連携へのリンク', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setupFetch();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('既定では「AI 連携」リンクを出さない', async () => {
    render(<OrganizationsHub />);
    await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());

    expect(screen.queryByRole('link', { name: 'AI 連携' })).not.toBeInTheDocument();
  });

  test('showAiConnections=false なら「AI 連携」リンクを出さない', async () => {
    render(<OrganizationsHub showAiConnections={false} />);
    await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());

    expect(screen.queryByRole('link', { name: 'AI 連携' })).not.toBeInTheDocument();
  });

  test('showAiConnections なら /ai-connections を指す「AI 連携」が ヘルプ と ログアウト の間に並ぶ', async () => {
    render(<OrganizationsHub showAiConnections />);
    await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());

    const help = screen.getByRole('link', { name: 'ヘルプ' });
    const ai = screen.getByRole('link', { name: 'AI 連携' });
    const logout = screen.getByRole('button', { name: 'ログアウト' });
    expect(ai).toHaveAttribute('href', '/ai-connections');
    expect(help.compareDocumentPosition(ai) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(ai.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

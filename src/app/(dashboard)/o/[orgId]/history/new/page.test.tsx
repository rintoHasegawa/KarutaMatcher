import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';

const push = vi.fn();
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
}));

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここでは呼び出し内容の検証が目的のため、
// グローバル fetch へ引数をそのまま透過する（x-org-id 付与は src/lib/api/client.test.ts で検証する）
vi.mock('@/lib/api/client', async (importOriginal) => ({
  // エラー本文の整形は実物を使う（非 JSON 応答の扱いも含めて検証するため）
  readApiErrorMessage: (await importOriginal<typeof import('@/lib/api/client')>()).readApiErrorMessage,
  apiFetch: (...args: Parameters<typeof fetch>) => (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

import MatchAddPage from './page';

/**
 * 仕様（SPEC_01「フォーム送信の二重送信防止」/ Issue #95）:
 * 対戦履歴の追加は，同一ティックの 2 連打・120ms 間隔の連打でも POST が 1 回しか飛ばない．
 * 成功して遷移する経路では保存中を解除せず，失敗時は遷移せず再送信できる状態に戻す．
 */

const HISTORY_PATH = '/o/test-org-id/history';
const PLAYERS = [
  { id: 'p1', name: 'アカ', name_kana: 'アカ', rank: 'C', deleted_at: null },
  { id: 'p2', name: 'イト', name_kana: 'イト', rank: 'C', deleted_at: null },
];

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function ngRes(error: string) {
  return { ok: false, status: 500, json: async () => ({ error }) } as Response;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/**
 * 画面表示に必要な GET を仕込み，POST /api/matches は引数どおりに応答する
 * @param post - POST /api/matches の応答
 */
function setupFetch(post: () => Promise<Response> = () => Promise.resolve(okRes([{ id: 'm1' }]))) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.startsWith('/api/matches/next-match-no')) return Promise.resolve(okRes({ matchNo: 1 }));
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(PLAYERS));
    if (path === '/api/matches' && init?.method === 'POST') return post();
    return Promise.resolve(okRes({ success: true }));
  });
  return fetchMock;
}

function postCount() {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url) === '/api/matches' && (init as RequestInit | undefined)?.method === 'POST',
  ).length;
}

function saveButton() {
  return screen.getByRole('button', { name: /^(保存|保存中\.\.\.)$/ });
}

/** 画面を表示し，ペアを 1 つ追加して保存できる状態にする */
async function renderWithPair(user: ReturnType<typeof userEvent.setup>) {
  renderWithAuth(<MatchAddPage />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'アカ' })).toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'アカ' }));
  await user.click(screen.getByRole('button', { name: 'イト' }));
  await waitFor(() => expect(saveButton()).toBeEnabled());
}

describe('MatchAddPage: 対戦履歴追加の二重送信防止', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    push.mockClear();
    replace.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('同一ティックで保存ボタンが 2 回押されても POST は 1 回だけ', async () => {
    const pending = deferred<Response>();
    setupFetch(() => pending.promise);
    const user = userEvent.setup();
    await renderWithPair(user);

    // 再レンダリング（ボタンの disabled 反映）を挟まずに 2 回クリックする
    const button = saveButton();
    await act(async () => {
      button.click();
      button.click();
    });

    expect(postCount()).toBe(1);

    await act(async () => {
      pending.resolve(okRes([{ id: 'm1' }]));
      await pending.promise;
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith(HISTORY_PATH));
    expect(push).toHaveBeenCalledTimes(1);
  });

  test('120ms 間隔の連打でも POST は 1 回だけ', async () => {
    const pending = deferred<Response>();
    setupFetch(() => pending.promise);
    const user = userEvent.setup();
    await renderWithPair(user);

    const button = saveButton();
    await act(async () => {
      button.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    await act(async () => {
      button.click();
    });

    expect(postCount()).toBe(1);
  });

  test('成功して遷移待ちの間は保存ボタンが無効のまま', async () => {
    setupFetch();
    const user = userEvent.setup();
    await renderWithPair(user);

    await user.click(saveButton());
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));

    expect(saveButton()).toBeDisabled();
    await act(async () => {
      saveButton().click();
    });
    expect(postCount()).toBe(1);
  });

  test('POST が失敗すると遷移せずエラーを表示し，再送信できる', async () => {
    setupFetch(() => Promise.resolve(ngRes('保存できません')));
    const user = userEvent.setup();
    await renderWithPair(user);

    await user.click(saveButton());

    await waitFor(() => expect(screen.getByText('保存できません')).toBeInTheDocument());
    expect(push).not.toHaveBeenCalled();
    expect(saveButton()).toBeEnabled();

    setupFetch();
    await user.click(saveButton());
    await waitFor(() => expect(push).toHaveBeenCalledWith(HISTORY_PATH));
    expect(postCount()).toBe(2);
  });

  test('通信エラーでも遷移せず，再送信できる', async () => {
    setupFetch(() => Promise.reject(new Error('network down')));
    const user = userEvent.setup();
    await renderWithPair(user);

    await user.click(saveButton());

    await waitFor(() => expect(screen.getByText('network down')).toBeInTheDocument());
    expect(push).not.toHaveBeenCalled();
    expect(saveButton()).toBeEnabled();
  });
});

// 仕様（Issue #414）: 番号の取得に失敗しても，入力中のペアを残したまま「再試行」で取り直せる
describe('MatchAddPage: 試合番号の再試行', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    push.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('取得失敗の間に入れたペアを残して番号を取り直し，保存できる', async () => {
    const fetchMock = setupFetch();
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
    let respondNextNo = () => Promise.resolve(ngRes('NG'));
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      String(url).startsWith('/api/matches/next-match-no') ? respondNextNo() : base(url, init),
    );
    const user = userEvent.setup();
    renderWithAuth(<MatchAddPage />);
    await user.click(await screen.findByRole('button', { name: 'アカ' }));
    await user.click(screen.getByRole('button', { name: 'イト' }));
    expect(saveButton()).toBeDisabled();

    const pending = deferred<Response>();
    respondNextNo = () => pending.promise;
    await user.click(await screen.findByRole('button', { name: '再試行' }));
    expect(await screen.findByRole('button', { name: '再試行中...' })).toBeDisabled();

    await act(async () => pending.resolve(okRes({ matchNo: 4 })));
    expect(screen.queryByRole('button', { name: /再試行/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('試合番号')).toHaveValue(4);
    expect(screen.getByText('対戦ペア（1組）')).toBeInTheDocument();

    await user.click(saveButton());
    await waitFor(() => expect(push).toHaveBeenCalledWith(HISTORY_PATH));
    expect(postCount()).toBe(1);
  });
});

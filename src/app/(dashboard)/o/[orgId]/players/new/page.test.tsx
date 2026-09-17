import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';

const push = vi.fn();
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
}));

import NewPlayerPage from './page';

/**
 * 仕様（SPEC_01「選手管理」）: name，grade，rank を入力して選手を新規登録する．
 * 二重送信の扱いは docs/04_SPEC/ に未記載のため，本テストでは以下を仕様として扱う．
 * 「1 回の登録操作で選手は 1 件だけ作成される（2 回目の送信は無視される）」
 */

const ORG_ID = 'test-org-id';
const PLAYERS_PATH = '/api/players';

function okRes(data: unknown = {}) {
  return { ok: true, json: async () => data };
}

function ngRes(status = 500) {
  return { ok: false, status, json: async () => ({ error: 'failed' }) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function postCalls() {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  return fetchMock.mock.calls.filter(
    (call) => String(call[0]) === PLAYERS_PATH && (call[1] as RequestInit)?.method === 'POST',
  );
}

/** POST /api/players の呼び出し回数 */
function postCount() {
  return postCalls().length;
}

/** POST /api/players に渡された body（n 回目） */
function postBody(index = 0) {
  return JSON.parse(String((postCalls()[index][1] as RequestInit).body));
}

/**
 * POST /api/players のレスポンスを差し替えられる fetch モックを用意する
 * @param postResponse - POST に対して返すもの（Promise や関数を渡すと保留・通信エラーを再現できる）
 */
function setupFetch(postResponse: unknown = okRes({ id: 'new-player' })) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const path = String(url);
    if (path === PLAYERS_PATH && init?.method === 'POST') {
      const value = typeof postResponse === 'function' ? postResponse() : postResponse;
      return value instanceof Promise ? value : Promise.resolve(value);
    }
    if (path.startsWith('/api/grade-options')) return Promise.resolve(okRes([]));
    return Promise.resolve(okRes([]));
  });
  return fetchMock;
}

/** 必須項目（名前・カナ）を入力して登録ボタンを押せる状態にする */
async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('名前'), 'ヤマダタロウ');
  await user.type(screen.getByLabelText('ナマエ（カナ）'), 'ヤマダタロウ');
}

function submitButton() {
  return screen.getByRole('button', { name: /登録|保存中/ });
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

describe('NewPlayerPage（選手登録）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    push.mockClear();
    replace.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('必須項目を入力して登録すると POST が 1 回だけ飛び，選手一覧へ遷移する', async () => {
    setupFetch(okRes({ id: 'new-player' }));
    const user = userEvent.setup();
    renderWithAuth(<NewPlayerPage />);

    await fillForm(user);
    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    expect(postCount()).toBe(1);
    expect(push).toHaveBeenCalledTimes(1);
    expect(postBody()).toMatchObject({
      name: 'ヤマダタロウ',
      nameKana: 'ヤマダタロウ',
      rank: 'C',
      gradeOptionId: null,
      isGuest: false,
    });
  });

  test('同一ティックで submit が 2 回発火しても POST は 1 回だけ（連打の回帰テスト）', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    const user = userEvent.setup();
    renderWithAuth(<NewPlayerPage />);

    await fillForm(user);

    // 再レンダリング（ボタンの disabled 反映）を挟まずに 2 回 submit する
    const form = formElement();
    await act(async () => {
      dispatchSubmit(form);
      dispatchSubmit(form);
    });

    expect(postCount()).toBe(1);

    await act(async () => {
      pending.resolve(okRes({ id: 'new-player' }));
      await pending.promise;
    });
    expect(push).toHaveBeenCalledTimes(1);
  });

  test('requestSubmit を同一ティックで 2 回呼んでも POST は 1 回だけ', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    const user = userEvent.setup();
    renderWithAuth(<NewPlayerPage />);

    await fillForm(user);

    const form = formElement();
    await act(async () => {
      form.requestSubmit();
      form.requestSubmit();
    });

    expect(postCount()).toBe(1);
  });

  test('120ms 間隔の連打でも POST は 1 回だけ', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    const user = userEvent.setup();
    renderWithAuth(<NewPlayerPage />);

    await fillForm(user);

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

  test('送信中はボタンが無効化され「保存中...」になるため 2 回目のクリックが届かない', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    const user = userEvent.setup();
    renderWithAuth(<NewPlayerPage />);

    await fillForm(user);
    await user.click(submitButton());

    await waitFor(() => expect(screen.getByRole('button', { name: '保存中...' })).toBeDisabled());

    await user.click(submitButton());
    expect(postCount()).toBe(1);
  });

  test('成功して遷移待ちの間に submit が再発火しても POST は増えない', async () => {
    setupFetch(okRes({ id: 'new-player' }));
    const user = userEvent.setup();
    renderWithAuth(<NewPlayerPage />);

    await fillForm(user);
    await user.click(submitButton());
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));

    // router.push 後も submitting のままなので、遷移完了までの submit は無視される
    const form = formElement();
    await act(async () => {
      dispatchSubmit(form);
    });

    expect(postCount()).toBe(1);
    expect(push).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '保存中...' })).toBeDisabled();
  });

  test('API がエラーを返すと遷移せず，再送信できる状態に戻る', async () => {
    setupFetch(ngRes(500));
    const user = userEvent.setup();
    renderWithAuth(<NewPlayerPage />);

    await fillForm(user);
    await user.click(submitButton());

    await waitFor(() => expect(screen.getByRole('button', { name: '登録' })).toBeEnabled());
    expect(push).not.toHaveBeenCalled();
    expect(postCount()).toBe(1);

    // 復帰後の再送信は通り、成功すれば遷移する
    setupFetch(okRes({ id: 'new-player' }));
    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    expect(postCount()).toBe(2);
  });

  test('通信エラー（fetch が reject）でも遷移せず，再送信できる状態に戻る', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    setupFetch(() => Promise.reject(new Error('network down')));
    const user = userEvent.setup();
    renderWithAuth(<NewPlayerPage />);

    await fillForm(user);
    await user.click(submitButton());

    await waitFor(() => expect(screen.getByRole('button', { name: '登録' })).toBeEnabled());
    expect(push).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalled();

    setupFetch(okRes({ id: 'new-player' }));
    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    expect(postCount()).toBe(2);
  });

  test('必須項目が未入力のまま submit されても POST は飛ばず，再送信できる状態に戻る', async () => {
    setupFetch(okRes({ id: 'new-player' }));
    const user = userEvent.setup();
    renderWithAuth(<NewPlayerPage />);

    // ボタンは無効だが、Enter 等でフォームが直接 submit される経路を再現する
    const form = formElement();
    await act(async () => {
      dispatchSubmit(form);
    });

    expect(postCount()).toBe(0);
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByText('名前を入力してください')).toBeInTheDocument();

    // バリデーション失敗でフォームがロックされず、入力後に送信できる
    await fillForm(user);
    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    expect(postCount()).toBe(1);
  });

  test('viewer ロールでは登録フォームを表示せず選手一覧へリダイレクトする', async () => {
    setupFetch();
    renderWithAuth(<NewPlayerPage />, { session: { role: 'viewer' } });

    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    expect(screen.queryByRole('button', { name: '登録' })).not.toBeInTheDocument();
  });
});

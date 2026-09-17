import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';

const push = vi.fn();
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  useParams: () => ({ id: 'p1' }),
}));

import EditPlayerPage from './page';

/**
 * 仕様（SPEC_01「選手管理」）: 既存選手の name，grade，rank を変更する（id は変更しない）．
 * 二重送信の扱いは docs/04_SPEC/ に未記載のため，本テストでは以下を仕様として扱う．
 * 「1 回の更新操作で PATCH は 1 回だけ飛ぶ（2 回目の送信は無視される）」
 */

const ORG_ID = 'test-org-id';
const PLAYER_PATH = '/api/players/p1';

const existingPlayer = {
  id: 'p1',
  org_id: ORG_ID,
  name: 'ヤマダタロウ',
  name_kana: 'ヤマダタロウ',
  rank: 'C',
  grade_option_id: null,
  is_guest: false,
  is_active: true,
  guest_org_name: null,
};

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

function patchCalls() {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  return fetchMock.mock.calls.filter(
    (call) => String(call[0]) === PLAYER_PATH && (call[1] as RequestInit)?.method === 'PATCH',
  );
}

function patchCount() {
  return patchCalls().length;
}

/**
 * 選手取得（GET）と更新（PATCH）の fetch モックを用意する
 * @param patchResponse - PATCH に対して返すもの（Promise や関数を渡すと保留・通信エラーを再現できる）
 */
function setupFetch(patchResponse: unknown = okRes({ id: 'p1' })) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const path = String(url);
    if (path === PLAYER_PATH && init?.method === 'PATCH') {
      const value = typeof patchResponse === 'function' ? patchResponse() : patchResponse;
      return value instanceof Promise ? value : Promise.resolve(value);
    }
    if (path === PLAYER_PATH) return Promise.resolve(okRes(existingPlayer));
    if (path.startsWith('/api/grade-options')) return Promise.resolve(okRes([]));
    return Promise.resolve(okRes([]));
  });
  return fetchMock;
}

function submitButton() {
  return screen.getByRole('button', { name: /更新|保存中/ });
}

function formElement() {
  const form = submitButton().closest('form');
  if (!form) throw new Error('form が見つかりません');
  return form;
}

function dispatchSubmit(form: HTMLFormElement) {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

/** 選手の読み込みが終わってフォームが表示されるまで待つ */
async function renderLoaded() {
  renderWithAuth(<EditPlayerPage />);
  await waitFor(() => expect(screen.getByRole('button', { name: '更新' })).toBeInTheDocument());
}

describe('EditPlayerPage（選手編集）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    push.mockClear();
    replace.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('既存選手を読み込んでフォームに反映し，更新すると PATCH が 1 回だけ飛んで一覧へ戻る', async () => {
    setupFetch(okRes({ id: 'p1' }));
    const user = userEvent.setup();
    await renderLoaded();

    expect(screen.getByLabelText('名前')).toHaveValue('ヤマダタロウ');

    await user.clear(screen.getByLabelText('名前'));
    await user.type(screen.getByLabelText('名前'), 'スズキハナコ');
    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    expect(patchCount()).toBe(1);
    expect(push).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String((patchCalls()[0][1] as RequestInit).body))).toMatchObject({
      name: 'スズキハナコ',
      rank: 'C',
      isActive: true,
    });
  });

  test('同一ティックで submit が 2 回発火しても PATCH は 1 回だけ（連打の回帰テスト）', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    await renderLoaded();

    const form = formElement();
    await act(async () => {
      dispatchSubmit(form);
      dispatchSubmit(form);
    });

    expect(patchCount()).toBe(1);

    await act(async () => {
      pending.resolve(okRes({ id: 'p1' }));
      await pending.promise;
    });
    expect(push).toHaveBeenCalledTimes(1);
  });

  test('requestSubmit を同一ティックで 2 回呼んでも PATCH は 1 回だけ', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    await renderLoaded();

    const form = formElement();
    await act(async () => {
      form.requestSubmit();
      form.requestSubmit();
    });

    expect(patchCount()).toBe(1);
  });

  test('送信中はボタンが無効化され，2 回目のクリックが届かない', async () => {
    const pending = deferred<unknown>();
    setupFetch(pending.promise);
    const user = userEvent.setup();
    await renderLoaded();

    await user.click(submitButton());
    await waitFor(() => expect(screen.getByRole('button', { name: '保存中...' })).toBeDisabled());

    await user.click(submitButton());
    expect(patchCount()).toBe(1);
  });

  test('API がエラーを返すと遷移せず，再送信できる状態に戻る', async () => {
    setupFetch(ngRes(500));
    const user = userEvent.setup();
    await renderLoaded();

    await user.click(submitButton());

    await waitFor(() => expect(screen.getByRole('button', { name: '更新' })).toBeEnabled());
    expect(push).not.toHaveBeenCalled();
    expect(patchCount()).toBe(1);

    setupFetch(okRes({ id: 'p1' }));
    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    expect(patchCount()).toBe(2);
  });

  test('通信エラー（fetch が reject）でも遷移せず，再送信できる状態に戻る', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    setupFetch(() => Promise.reject(new Error('network down')));
    const user = userEvent.setup();
    await renderLoaded();

    await user.click(submitButton());

    await waitFor(() => expect(screen.getByRole('button', { name: '更新' })).toBeEnabled());
    expect(push).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalled();

    setupFetch(okRes({ id: 'p1' }));
    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    expect(patchCount()).toBe(2);
  });

  test('必須項目を空にして submit されても PATCH は飛ばず，再送信できる状態に戻る', async () => {
    setupFetch(okRes({ id: 'p1' }));
    const user = userEvent.setup();
    await renderLoaded();

    await user.clear(screen.getByLabelText('名前'));

    const form = formElement();
    await act(async () => {
      dispatchSubmit(form);
    });

    expect(patchCount()).toBe(0);
    expect(screen.getByText('名前を入力してください')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('名前'), 'スズキハナコ');
    await user.click(submitButton());

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    expect(patchCount()).toBe(1);
  });

  test('選手が見つからない場合はフォームを表示しない', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(String(url) === PLAYER_PATH ? ngRes(404) : okRes([])),
    );

    renderWithAuth(<EditPlayerPage />);

    await waitFor(() => expect(screen.getByText('選手が見つかりません')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: '更新' })).not.toBeInTheDocument();
  });
});

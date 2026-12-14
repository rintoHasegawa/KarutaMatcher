import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { renderWithAuth } from '@/test-utils/auth';
import { createPlayer } from '@/test-utils/fixtures/player';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import PlayersPage from './page';

/**
 * 仕様（SPEC_02「マルチテナント」）: ID 指定の削除で対象が 0 件（別の会・既に削除済み等）のときは 404．
 * 一覧側の扱い（ユーザー判断で確定）:
 * - DELETE が成功 または 404 なら一覧を取り直す（404 は別の端末で削除済み等で一覧が古いだけ）
 * - それ以外の失敗は API の error 本文（無ければ PLAYER_MESSAGES.deleteFailed）を role="alert" で表示する
 * - 通信エラーは AUTH_MESSAGES.networkError を表示する
 * - いずれの場合も確認ダイアログは閉じる
 */

const PLAYER = { ...createPlayer({ id: 'p1', name: '山田太郎' }), grade_options: null };
const DELETE_PATH = '/api/players/p1';

type FetchResponse = { ok: boolean; status: number; json: () => Promise<unknown> };

function res(status: number, body: unknown): FetchResponse {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function fetchMock() {
  return fetch as ReturnType<typeof vi.fn>;
}

/** 選手一覧の取得（GET /api/players?...）の回数 */
function listFetchCount() {
  return fetchMock().mock.calls.filter((call) => String(call[0]).startsWith('/api/players?')).length;
}

function deleteCalls() {
  return fetchMock().mock.calls.filter(
    (call) => String(call[0]) === DELETE_PATH && (call[1] as RequestInit | undefined)?.method === 'DELETE',
  );
}

/**
 * 一覧取得と削除の fetch モックを用意する
 * @param deleteResponse - DELETE に対して返す応答を作る関数（throw すると通信エラーを再現する）
 */
function setupFetch(deleteResponse: () => Promise<FetchResponse>) {
  fetchMock().mockImplementation((url: string, init?: RequestInit) => {
    const path = String(url);
    if (path === DELETE_PATH && init?.method === 'DELETE') return deleteResponse();
    if (path.startsWith('/api/players?')) return Promise.resolve(res(200, [PLAYER]));
    if (path === '/api/sort-settings') return Promise.resolve(res(200, {}));
    return Promise.resolve(res(200, []));
  });
}

function dialog() {
  const el = document.querySelector('dialog');
  if (!el) throw new Error('dialog が見つかりません');
  return el;
}

/** 一覧の表示を待ち，選手の削除ボタン → 確認ダイアログの削除を押す */
async function deleteFromList() {
  const user = userEvent.setup();
  renderWithAuth(<PlayersPage />);
  const row = (await screen.findByText('山田太郎')).closest('tr');
  if (!row) throw new Error('行が見つかりません');
  // 初期表示の取得が落ち着いてから回数を数える
  await waitFor(() => expect(listFetchCount()).toBeGreaterThan(0));
  const before = listFetchCount();

  await user.click(within(row).getByRole('button', { name: '削除' }));
  expect(dialog()).toHaveAttribute('open');
  await user.click(within(dialog()).getByRole('button', { name: '削除' }));
  await waitFor(() => expect(deleteCalls()).toHaveLength(1));
  return { before };
}

describe('PlayersPage（選手一覧）の削除', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test('削除が成功すると一覧を取り直し，エラーは表示せずダイアログを閉じる', async () => {
    setupFetch(async () => res(200, { success: true }));

    const { before } = await deleteFromList();

    await waitFor(() => expect(listFetchCount()).toBeGreaterThan(before));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(dialog()).not.toHaveAttribute('open');
  });

  test('削除が 404（別の端末で削除済み等）なら一覧を取り直し，エラーは表示せずダイアログを閉じる', async () => {
    setupFetch(async () => res(404, { error: '選手が見つかりません' }));

    const { before } = await deleteFromList();

    await waitFor(() => expect(listFetchCount()).toBeGreaterThan(before));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(dialog()).not.toHaveAttribute('open');
  });

  test('削除が 500 で API の error 本文があれば，その本文を alert で表示し，一覧は取り直さない', async () => {
    setupFetch(async () => res(500, { error: '削除に失敗しました' }));

    const { before } = await deleteFromList();

    expect(await screen.findByRole('alert')).toHaveTextContent('削除に失敗しました');
    expect(listFetchCount()).toBe(before);
    expect(dialog()).not.toHaveAttribute('open');
  });

  test('削除が 500 で error 本文が無ければ，定型文 deleteFailed を表示する', async () => {
    setupFetch(async () => ({
      ok: false,
      status: 500,
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input');
      },
    }));

    await deleteFromList();

    expect(await screen.findByRole('alert')).toHaveTextContent(PLAYER_MESSAGES.deleteFailed);
    expect(dialog()).not.toHaveAttribute('open');
  });

  test('通信エラーなら networkError を表示し，ダイアログを閉じる', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setupFetch(async () => {
      throw new TypeError('Failed to fetch');
    });

    const { before } = await deleteFromList();

    expect(await screen.findByRole('alert')).toHaveTextContent(AUTH_MESSAGES.networkError);
    expect(listFetchCount()).toBe(before);
    expect(dialog()).not.toHaveAttribute('open');
  });

  test('失敗の表示は次の削除が成功すると消える', async () => {
    let call = 0;
    setupFetch(async () => {
      call += 1;
      return call === 1 ? res(500, { error: '削除に失敗しました' }) : res(200, { success: true });
    });
    const user = userEvent.setup();

    await deleteFromList();
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    const row = screen.getByText('山田太郎').closest('tr');
    if (!row) throw new Error('行が見つかりません');
    await user.click(within(row).getByRole('button', { name: '削除' }));
    await user.click(within(dialog()).getByRole('button', { name: '削除' }));

    await waitFor(() => expect(deleteCalls()).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});

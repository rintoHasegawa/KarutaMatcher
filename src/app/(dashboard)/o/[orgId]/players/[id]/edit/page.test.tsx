import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUTH_MESSAGES, EDIT_CONFLICT_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { ORG_ID_HEADER } from '@/constants/org';
import { renderWithAuth } from '@/test-utils/auth';
import {
  emitDbChange,
  emitFormShare,
  resetFormShareMock,
  sentFormShares,
  setRealtimeMembers,
} from '@/test-utils/realtime';

const push = vi.fn();
const replace = vi.fn();
/** useParams が返す値（テストごとに id を差し替えて再取得を再現する） */
const params = { id: 'p1' };

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  useParams: () => params,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

import NewPlayerPage from '../../new/page';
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
    params.id = 'p1';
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

  // 仕様（SPEC_01「選手管理 > アクティブ設定」）: 編集でも「アクティブ」の値を isActive として PATCH する
  test('「アクティブ」のチェックを外して更新すると isActive: false を送る', async () => {
    setupFetch(okRes({ id: 'p1' }));
    const user = userEvent.setup();
    await renderLoaded();

    expect(screen.getByLabelText('アクティブ')).toBeChecked();
    await user.click(screen.getByLabelText('アクティブ'));
    await user.click(submitButton());

    await waitFor(() => expect(patchCount()).toBe(1));
    expect(JSON.parse(String((patchCalls()[0][1] as RequestInit).body)).isActive).toBe(false);
  });

  /**
   * 仕様（SPEC_01「選手管理 > 送信失敗の表示」）:
   * 送信失敗（400 / 500 / 通信エラー）時はフォーム内にエラーメッセージを表示し，再送信できる状態に戻す．
   * API のエラー本文（{ error }）があればそれを，無ければ PLAYER_MESSAGES（通信エラーは AUTH_MESSAGES.networkError）．
   * メッセージは次の送信開始時に消す．
   */
  describe('送信失敗の表示', () => {
    function formAlert() {
      return within(formElement()).queryByRole('alert');
    }

    function errorRes(status: number, json: () => Promise<unknown>) {
      return { ok: false, status, json };
    }

    test('送信前はエラーメッセージを表示しない', async () => {
      setupFetch();
      await renderLoaded();

      expect(formAlert()).not.toBeInTheDocument();
    });

    test('400 でエラー本文があれば，その文言を表示し再送信できる', async () => {
      setupFetch(errorRes(400, async () => ({ error: '級が不正です' })));
      const user = userEvent.setup();
      await renderLoaded();

      await user.click(submitButton());

      await waitFor(() => expect(formAlert()).toHaveTextContent('級が不正です'));
      expect(screen.getByRole('button', { name: '更新' })).toBeEnabled();
      expect(push).not.toHaveBeenCalled();
    });

    test('500 でエラー本文があれば，その文言を表示する', async () => {
      setupFetch(errorRes(500, async () => ({ error: '更新に失敗しました' })));
      const user = userEvent.setup();
      await renderLoaded();

      await user.click(submitButton());

      await waitFor(() => expect(formAlert()).toHaveTextContent('更新に失敗しました'));
    });

    test('500 で本文が JSON でなければ，更新失敗の定型文を表示する', async () => {
      setupFetch(
        errorRes(500, async () => {
          throw new SyntaxError('Unexpected token <');
        }),
      );
      const user = userEvent.setup();
      await renderLoaded();

      await user.click(submitButton());

      await waitFor(() => expect(formAlert()).toHaveTextContent(PLAYER_MESSAGES.updateFailed));
      expect(screen.getByRole('button', { name: '更新' })).toBeEnabled();
      expect(push).not.toHaveBeenCalled();
    });

    test('500 で本文に error が無ければ，更新失敗の定型文を表示する', async () => {
      setupFetch(errorRes(500, async () => ({})));
      const user = userEvent.setup();
      await renderLoaded();

      await user.click(submitButton());

      await waitFor(() => expect(formAlert()).toHaveTextContent(PLAYER_MESSAGES.updateFailed));
    });

    test('通信エラーなら通信エラーの定型文を表示し，再送信できる', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      setupFetch(() => Promise.reject(new TypeError('Failed to fetch')));
      const user = userEvent.setup();
      await renderLoaded();

      await user.click(submitButton());

      await waitFor(() => expect(formAlert()).toHaveTextContent(AUTH_MESSAGES.networkError));
      expect(screen.getByRole('button', { name: '更新' })).toBeEnabled();
      expect(push).not.toHaveBeenCalled();
    });

    test('再送信を開始するとエラーメッセージが消え，成功すれば一覧へ遷移する', async () => {
      setupFetch(errorRes(500, async () => ({})));
      const user = userEvent.setup();
      await renderLoaded();

      await user.click(submitButton());
      await waitFor(() => expect(formAlert()).toBeInTheDocument());

      const pending = deferred<unknown>();
      setupFetch(pending.promise);
      await user.click(submitButton());

      await waitFor(() => expect(screen.getByRole('button', { name: '保存中...' })).toBeDisabled());
      expect(formAlert()).not.toBeInTheDocument();
      expect(patchCount()).toBe(2);

      await act(async () => {
        pending.resolve(okRes({ id: 'p1' }));
        await pending.promise;
      });
      await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    });
  });

  describe('URL 直接アクセス時の読み込み（Issue #96）', () => {
    /** GET /api/players/<id> の呼び出しだけを取り出す */
    function playerGetCalls(path = PLAYER_PATH) {
      const fetchMock = fetch as ReturnType<typeof vi.fn>;
      return fetchMock.mock.calls.filter(
        (call) => String(call[0]) === path && !(call[1] as RequestInit)?.method,
      );
    }

    test('StrictMode（開発時の初回表示）でも選手情報が表示され，取得には x-org-id が付く', async () => {
      setupFetch();
      // Next.js の開発時と同じく，ルート全体（Provider を含む）を StrictMode で描画する
      renderWithAuth(<EditPlayerPage />, { reactStrictMode: true });

      await waitFor(() => expect(screen.getByLabelText('名前')).toHaveValue('ヤマダタロウ'));
      expect(screen.queryByText('選手が見つかりません')).not.toBeInTheDocument();

      const calls = playerGetCalls();
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        expect(new Headers((call[1] as RequestInit).headers).get(ORG_ID_HEADER)).toBe(ORG_ID);
      }
    });

    test('StrictMode で破棄された 1 回目の取得が後から失敗で返っても，表示中の選手情報は消えない', async () => {
      const first = deferred<unknown>();
      let getCount = 0;
      const fetchMock = fetch as ReturnType<typeof vi.fn>;
      fetchMock.mockImplementation((url: string) => {
        if (String(url) === PLAYER_PATH) {
          getCount += 1;
          return getCount === 1 ? first.promise : Promise.resolve(okRes(existingPlayer));
        }
        return Promise.resolve(okRes([]));
      });

      // Next.js の開発時と同じく，ルート全体（Provider を含む）を StrictMode で描画する
      renderWithAuth(<EditPlayerPage />, { reactStrictMode: true });
      await waitFor(() => expect(screen.getByLabelText('名前')).toHaveValue('ヤマダタロウ'));

      await act(async () => {
        first.resolve(ngRes(401));
        await first.promise;
      });

      expect(screen.queryByText('選手が見つかりません')).not.toBeInTheDocument();
      expect(screen.getByLabelText('名前')).toHaveValue('ヤマダタロウ');
    });

    test('選手の取得中は「読み込み中...」を表示する', async () => {
      const pending = deferred<unknown>();
      const fetchMock = fetch as ReturnType<typeof vi.fn>;
      fetchMock.mockImplementation((url: string) =>
        String(url) === PLAYER_PATH ? pending.promise : Promise.resolve(okRes([])),
      );

      renderWithAuth(<EditPlayerPage />);
      expect(screen.getByText('読み込み中...')).toBeInTheDocument();

      await act(async () => {
        pending.resolve(okRes(existingPlayer));
        await pending.promise;
      });
      await waitFor(() => expect(screen.getByLabelText('名前')).toHaveValue('ヤマダタロウ'));
      expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument();
    });

    test('取得が通信エラー（fetch が reject）になると「選手が見つかりません」を表示する', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const fetchMock = fetch as ReturnType<typeof vi.fn>;
      fetchMock.mockImplementation((url: string) =>
        String(url) === PLAYER_PATH
          ? Promise.reject(new Error('network down'))
          : Promise.resolve(okRes([])),
      );

      renderWithAuth(<EditPlayerPage />);

      await waitFor(() => expect(screen.getByText('選手が見つかりません')).toBeInTheDocument());
      expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '更新' })).not.toBeInTheDocument();
      expect(consoleError).toHaveBeenCalled();
    });

    test('応答の JSON 解析が失敗しても「選手が見つかりません」を表示し，読み込み中のままにならない', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const fetchMock = fetch as ReturnType<typeof vi.fn>;
      fetchMock.mockImplementation((url: string) =>
        String(url) === PLAYER_PATH
          ? Promise.resolve({
              ok: true,
              json: async () => {
                throw new SyntaxError('bad json');
              },
            })
          : Promise.resolve(okRes([])),
      );

      renderWithAuth(<EditPlayerPage />);

      await waitFor(() => expect(screen.getByText('選手が見つかりません')).toBeInTheDocument());
      expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument();
    });

    test('選手 ID が変わったとき，古い ID の応答が後から返っても新しい選手の表示を上書きしない', async () => {
      const oldRes = deferred<unknown>();
      const fetchMock = fetch as ReturnType<typeof vi.fn>;
      fetchMock.mockImplementation((url: string) => {
        const path = String(url);
        if (path === PLAYER_PATH) return oldRes.promise;
        if (path === '/api/players/p2') {
          return Promise.resolve(okRes({ ...existingPlayer, id: 'p2', name: 'スズキハナコ' }));
        }
        return Promise.resolve(okRes([]));
      });

      const { rerender } = renderWithAuth(<EditPlayerPage />);
      params.id = 'p2';
      rerender(<EditPlayerPage />);

      await waitFor(() => expect(screen.getByLabelText('名前')).toHaveValue('スズキハナコ'));

      await act(async () => {
        oldRes.resolve(okRes(existingPlayer));
        await oldRes.promise;
      });
      expect(screen.getByLabelText('名前')).toHaveValue('スズキハナコ');
    });

    test('選手 ID が変わったとき，古い ID の失敗応答が後から返っても「選手が見つかりません」にならない', async () => {
      const oldRes = deferred<unknown>();
      const fetchMock = fetch as ReturnType<typeof vi.fn>;
      fetchMock.mockImplementation((url: string) => {
        const path = String(url);
        if (path === PLAYER_PATH) return oldRes.promise;
        if (path === '/api/players/p2') {
          return Promise.resolve(okRes({ ...existingPlayer, id: 'p2', name: 'スズキハナコ' }));
        }
        return Promise.resolve(okRes([]));
      });

      const { rerender } = renderWithAuth(<EditPlayerPage />);
      params.id = 'p2';
      rerender(<EditPlayerPage />);
      await waitFor(() => expect(screen.getByLabelText('名前')).toHaveValue('スズキハナコ'));

      await act(async () => {
        oldRes.resolve(ngRes(404));
        await oldRes.promise;
      });
      expect(screen.queryByText('選手が見つかりません')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '更新' })).toBeInTheDocument();
    });

    test('一度「選手が見つかりません」になった後，別の選手 ID の取得に成功すると表示が戻る', async () => {
      const fetchMock = fetch as ReturnType<typeof vi.fn>;
      fetchMock.mockImplementation((url: string) => {
        const path = String(url);
        if (path === '/api/players/missing') return Promise.resolve(ngRes(404));
        if (path === PLAYER_PATH) return Promise.resolve(okRes(existingPlayer));
        return Promise.resolve(okRes([]));
      });

      params.id = 'missing';
      const { rerender } = renderWithAuth(<EditPlayerPage />);
      await waitFor(() => expect(screen.getByText('選手が見つかりません')).toBeInTheDocument());

      params.id = 'p1';
      rerender(<EditPlayerPage />);

      await waitFor(() => expect(screen.getByLabelText('名前')).toHaveValue('ヤマダタロウ'));
      expect(screen.queryByText('選手が見つかりません')).not.toBeInTheDocument();
    });

    test('応答が返る前にアンマウントされてもエラーにならない', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const pending = deferred<unknown>();
      const fetchMock = fetch as ReturnType<typeof vi.fn>;
      fetchMock.mockImplementation((url: string) =>
        String(url) === PLAYER_PATH ? pending.promise : Promise.resolve(okRes([])),
      );

      const { unmount } = renderWithAuth(<EditPlayerPage />);
      unmount();

      await act(async () => {
        pending.resolve(okRes(existingPlayer));
        await pending.promise;
      });
      expect(consoleError).not.toHaveBeenCalled();
    });
  });

  /**
   * 仕様（今回合意）: DB の読みが旧形式（カタカナ・「・」等）でも，ひらがなに正規化してフォームに表示し，
   * そのまま更新できる．読み欄はラベル「よみ（ひらがな）」．
   */
  describe('旧形式の読みの正規化', () => {
    /** 指定した読みの選手を返す fetch モックを用意する */
    function setupFetchWithKana(nameKana: string | null) {
      const fetchMock = fetch as ReturnType<typeof vi.fn>;
      fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        const path = String(url);
        if (path === PLAYER_PATH && init?.method === 'PATCH') return Promise.resolve(okRes({ id: 'p1' }));
        if (path === PLAYER_PATH) return Promise.resolve(okRes({ ...existingPlayer, name_kana: nameKana }));
        return Promise.resolve(okRes([]));
      });
    }

    function kanaInput() {
      return screen.getByLabelText('よみ（ひらがな）');
    }

    test.each([
      ['カタカナ', 'ヤマダタロウ', 'やまだたろう'],
      ['中黒を含むカタカナ', 'ヤマダ・タロウ', 'やまだたろう'],
      ['空白を含むカタカナ', 'ヤマダ　タロウ', 'やまだたろう'],
      ['長音符を含むカタカナ', 'オーノ', 'おーの'],
      ['ひらがな（新形式）', 'やまだ', 'やまだ'],
    ])('読みが %s のとき，ひらがなでフォームに表示し，警告を出さない', async (_label, stored, expected) => {
      setupFetchWithKana(stored);
      await renderLoaded();

      expect(kanaInput()).toHaveValue(expected);
      expect(screen.queryByText('ひらがなで入力してください')).not.toBeInTheDocument();
      expect(submitButton()).toBeEnabled();
    });

    test('旧形式（カタカナ・中黒）の選手を，読みを触らずに更新するとひらがなの読みで PATCH される', async () => {
      setupFetchWithKana('ヤマダ・タロウ');
      const user = userEvent.setup();
      await renderLoaded();

      await user.click(submitButton());

      await waitFor(() => expect(patchCount()).toBe(1));
      expect(JSON.parse(String((patchCalls()[0][1] as RequestInit).body))).toMatchObject({
        nameKana: 'やまだたろう',
      });
      await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
    });

    test('読み欄にカタカナを入力するとひらがなに変換される', async () => {
      setupFetchWithKana('やまだ');
      const user = userEvent.setup();
      await renderLoaded();

      await user.clear(kanaInput());
      await user.type(kanaInput(), 'スズキ');

      expect(kanaInput()).toHaveValue('すずき');
    });

    test('読み欄に英字を入れると警告が出て更新ボタンを押せない', async () => {
      setupFetchWithKana('やまだ');
      const user = userEvent.setup();
      await renderLoaded();

      await user.type(kanaInput(), 'a');

      expect(screen.getByText('ひらがなで入力してください')).toBeInTheDocument();
      expect(submitButton()).toBeDisabled();
    });
  });
});

/**
 * 仕様（Issue #258）: 選手の編集画面は，入力途中の内容を欄単位で共有する．
 * 保存では，自分が変えた欄をほかの人が先に別の値で保存していたら止め，入力を残して保存済みの値を知らせる．
 */
describe('EditPlayerPage の共同編集', () => {
  const PATH = `/o/${ORG_ID}/players/p1/edit`;
  const SAVED = { ...existingPlayer, name: '山田', name_kana: 'やまだ', is_guest: true, guest_org_name: 'A会' };
  /** 取り直し（通知をまとめる待ち時間を含む）を待つ上限 */
  const WAIT = { timeout: 3000 };

  /** サーバーに保存されている選手．ほかの人の保存を再現するときに差し替える */
  let saved: typeof SAVED;
  let respondGet: () => unknown;
  let respondPatch: () => unknown;

  const nameInput = () => screen.getByLabelText('名前');
  const orgNameInput = () => screen.getByLabelText('所属かるた会名');
  const guestCheckbox = () => screen.getByLabelText('ゲスト選手');
  const lastBody = () => JSON.parse(String((patchCalls().at(-1)![1] as RequestInit).body));
  const conflictRes = (conflicts: Record<string, unknown>) => ({
    ok: false,
    status: 409,
    json: async () => ({ error: EDIT_CONFLICT_MESSAGES.changedByOthers, conflicts }),
  });

  let stamp = 0;
  /** ほかの人（花子）の画面から届く，入力途中の内容 */
  function emitRemote(key: string, value: unknown, base: unknown, overrides: Record<string, unknown> = {}) {
    stamp += 1000;
    emitFormShare({
      path: PATH,
      c: 'tab-hanako',
      u: 'hanako',
      entries: [{ key, n: stamp, c: 'tab-hanako', u: 'hanako', value, base, seen: [] }],
      cleared: [],
      typing: [key],
      ...overrides,
    });
  }

  function sentEntries() {
    return sentFormShares().flatMap((p) => p.entries as { key: string; value: unknown; base: unknown }[]);
  }

  async function renderEdit(role: 'editor' | 'viewer' = 'editor') {
    const user = userEvent.setup();
    const view = renderWithAuth(<EditPlayerPage />, { session: { role } });
    if (role !== 'viewer') await waitFor(() => expect(nameInput()).toHaveValue(saved.name));
    return { user, ...view };
  }

  async function retype(user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) {
    await user.clear(input);
    await user.type(input, text);
  }

  beforeEach(() => {
    saved = SAVED;
    stamp = 0;
    respondGet = () => okRes(saved);
    respondPatch = () => okRes(saved);
    push.mockClear();
    replace.mockClear();
    params.id = 'p1';
    resetFormShareMock();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === PLAYER_PATH) return init?.method === 'PATCH' ? respondPatch() : respondGet();
      if (url === '/api/members/names') return okRes({ hanako: '花子' });
      return okRes([]);
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    resetFormShareMock();
    vi.restoreAllMocks();
  });

  describe('入力途中の共有', () => {
    test('入力した欄だけを，画面のパスと元の値を付けて送る', async () => {
      const { user } = await renderEdit();
      await retype(user, nameInput(), '佐藤');

      await waitFor(() => expect(sentEntries().at(-1)).toMatchObject({ key: 'name', value: '佐藤', base: '山田' }));
      expect(new Set(sentEntries().map((e) => e.key))).toEqual(new Set(['name']));
      for (const payload of sentFormShares()) expect(payload.path).toBe(PATH);
    });

    test('ほかの人の入力がその欄に出て，自分が入力中の別の欄は変わらない．保存すると両方が送られる', async () => {
      const { user } = await renderEdit();
      await retype(user, nameInput(), '佐藤');
      emitRemote('rank', 'A', 'C');

      expect(screen.getByLabelText('級')).toHaveValue('A');
      expect(nameInput()).toHaveValue('佐藤');

      await user.click(submitButton());
      await waitFor(() => expect(patchCount()).toBe(1));
      expect(lastBody()).toMatchObject({ name: '佐藤', rank: 'A', expected: { name: '山田', rank: 'C' } });
    });

    test('別の画面の内容・形の違う内容は反映しない', async () => {
      await renderEdit();
      emitRemote('name', '別の選手', '山田', { path: `/o/${ORG_ID}/players/p2/edit` });
      emitRemote('name', 123, '山田');
      emitRemote('rank', 'Z', 'C');
      emitRemote('isGuest', 'no', true);
      emitFormShare(null);

      expect(nameInput()).toHaveValue('山田');
      expect(screen.getByLabelText('級')).toHaveValue('C');
      expect(guestCheckbox()).toBeChecked();
    });

    test('同じ画面にいる人が入力している欄に「○○さんが入力中」を出す', async () => {
      setRealtimeMembers([{ userId: 'hanako', path: PATH, presence_ref: 'r1' }]);
      await renderEdit();
      emitRemote('name', '佐藤', '山田');

      const label = await screen.findByText('花子さんが入力中');
      expect(nameInput().closest('form > div')).toContainElement(label);
    });

    test('後から開いた人が現れたら，それまでの入力を送り直す', async () => {
      const { user, rerender } = await renderEdit();
      await user.selectOptions(screen.getByLabelText('級'), 'B');
      await waitFor(() => expect(sentEntries()).toHaveLength(1));

      setRealtimeMembers([{ userId: 'hanako', path: PATH, presence_ref: 'r1' }]);
      rerender(<EditPlayerPage />);

      await waitFor(() => expect(sentEntries().length).toBeGreaterThan(1));
      expect(sentEntries().at(-1)).toMatchObject({ key: 'rank', value: 'B' });
    });

    test('日本語入力の変換中は，ほかの人の入力で欄が書き換わらない', async () => {
      await renderEdit();
      fireEvent.compositionStart(nameInput());
      fireEvent.change(nameInput(), { target: { value: '山田さ' } });
      emitRemote('name', '鈴木', '山田');
      expect(nameInput()).toHaveValue('山田さ');

      fireEvent.change(nameInput(), { target: { value: '山田佐' } });
      fireEvent.compositionEnd(nameInput());
      expect(nameInput()).toHaveValue('山田佐');
    });

    test('よみの変換中も書き換わらず，確定するとひらがなになって送られる', async () => {
      await renderEdit();
      const kana = screen.getByLabelText('よみ（ひらがな）');
      fireEvent.compositionStart(kana);
      fireEvent.change(kana, { target: { value: 'サトウ' } });
      emitRemote('nameKana', 'すずき', 'やまだ');
      expect(kana).toHaveValue('サトウ');

      fireEvent.compositionEnd(kana, { target: { value: 'サトウ' } });
      expect(kana).toHaveValue('さとう');
      await waitFor(() => expect(sentEntries().at(-1)).toMatchObject({ key: 'nameKana', value: 'さとう' }));
      expect(sentEntries().map((e) => e.value)).not.toContain('サトウ');
    });

    describe('よみの変換を取り消した', () => {
      const kana = () => screen.getByLabelText('よみ（ひらがな）');
      const startComposing = () => {
        fireEvent.compositionStart(kana());
        fireEvent.change(kana(), { target: { value: 'やまだサ' } });
      };
      /** 取り消すと，入力欄は変換を始める前の値に戻ってから変換が終わる */
      const cancelComposing = () => {
        fireEvent.change(kana(), { target: { value: 'やまだ' } });
        fireEvent.compositionEnd(kana());
      };
      /** よみについて送った内容（入力も，入力を終わらせる知らせも） */
      const sentAboutKana = () =>
        sentFormShares()
          .flatMap((p) => [...(p.entries as { key: string }[]), ...(p.cleared as { key: string }[])])
          .filter(({ key }) => key === 'nameKana');

      test('変換中にほかの人がよみを保存していたら，その値が出て，別の欄を保存してもよみは変わらない', async () => {
        const { user } = await renderEdit();
        startComposing();
        saved = { ...SAVED, name_kana: 'すずき', rank: 'A' };
        emitDbChange('players');
        await waitFor(() => expect(screen.getByLabelText('級')).toHaveValue('A'), WAIT);
        expect(kana()).toHaveValue('やまだサ');

        cancelComposing();
        expect(kana()).toHaveValue('すずき');

        await retype(user, nameInput(), '佐藤');
        await user.click(submitButton());
        await waitFor(() => expect(patchCount()).toBe(1));
        expect(lastBody()).toMatchObject({
          name: '佐藤',
          nameKana: 'すずき',
          expected: { name: '山田', nameKana: 'すずき' },
        });
        expect(sentAboutKana()).toEqual([]);
      });

      test('変換中にほかの人の入力途中が届いていたら，その値が出て，元に戻す内容を送らない', async () => {
        const { user } = await renderEdit();
        startComposing();
        emitRemote('nameKana', 'すずき', 'やまだ');
        cancelComposing();
        expect(kana()).toHaveValue('すずき');

        await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
        expect(sentAboutKana()).toEqual([]);

        // 保存すると，画面に出ているほかの人の入力も一緒に送る（元の値は，その人が入力を始めたときの値）
        await retype(user, nameInput(), '佐藤');
        await user.click(submitButton());
        await waitFor(() => expect(patchCount()).toBe(1));
        expect(lastBody()).toMatchObject({ nameKana: 'すずき', expected: { nameKana: 'やまだ' } });
      });

      test('何も届いていなければ，元の値のままで，変更として送らない', async () => {
        await renderEdit();
        startComposing();
        cancelComposing();
        await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
        expect(kana()).toHaveValue('やまだ');
        expect(sentAboutKana()).toEqual([]);
      });
    });

    test('変換中にほかの人がよみを保存しても，確定すれば自分の変更になり，元の値は始めたときのまま送る', async () => {
      const { user } = await renderEdit();
      const kana = screen.getByLabelText('よみ（ひらがな）');
      fireEvent.compositionStart(kana);
      fireEvent.change(kana, { target: { value: 'サトウ' } });
      saved = { ...SAVED, name_kana: 'すずき', rank: 'A' };
      emitDbChange('players');
      await waitFor(() => expect(screen.getByLabelText('級')).toHaveValue('A'), WAIT);
      fireEvent.compositionEnd(kana);

      expect(kana).toHaveValue('さとう');
      await user.click(submitButton());
      await waitFor(() => expect(patchCount()).toBe(1));
      expect(lastBody()).toMatchObject({ nameKana: 'さとう', expected: { nameKana: 'やまだ' } });
    });

    test('キャンセルすると，自分の入力を取り消したことをほかの画面へ知らせて一覧へ戻る', async () => {
      const { user } = await renderEdit();
      await retype(user, nameInput(), '佐藤');
      await user.click(screen.getByRole('button', { name: 'キャンセル' }));

      expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`);
      expect(sentFormShares().at(-1)).toMatchObject({ cleared: [{ key: 'name', kind: 'discarded' }] });
      expect(patchCount()).toBe(0);
    });

    test('保存すると，保存したことをほかの画面へ知らせる', async () => {
      const { user } = await renderEdit();
      await retype(user, nameInput(), '佐藤');
      await user.click(submitButton());

      await waitFor(() => expect(push).toHaveBeenCalled());
      expect(sentFormShares().at(-1)).toMatchObject({ cleared: [{ key: 'name', kind: 'saved' }] });
    });

    test('viewer は一覧へ戻され，選手を取得せず，共有にも加わらない', async () => {
      await renderEdit('viewer');
      expect(replace).toHaveBeenCalledWith(`/o/${ORG_ID}/players`);
      expect(screen.queryByLabelText('名前')).not.toBeInTheDocument();
      emitRemote('name', '佐藤', '山田');
      emitDbChange('players');
      await act(() => new Promise((resolve) => setTimeout(resolve, 500)));

      const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
      expect(urls).not.toContain(PLAYER_PATH);
      expect(sentFormShares()).toEqual([]);
    });

    test('選手の追加は共有しない', async () => {
      const user = userEvent.setup();
      renderWithAuth(<NewPlayerPage />);
      await user.type(await screen.findByLabelText('名前'), '佐藤');
      emitRemote('name', '鈴木', '', { path: `/o/${ORG_ID}/players/new` });
      await act(() => new Promise((resolve) => setTimeout(resolve, 400)));

      expect(nameInput()).toHaveValue('佐藤');
      expect(sentFormShares()).toEqual([]);
    });
  });

  describe('ほかの人の保存の反映', () => {
    test('変えていない欄は最新に合わせ，自分が変えた欄の入力は残す', async () => {
      const { user } = await renderEdit();
      await retype(user, nameInput(), '佐藤');
      saved = { ...SAVED, name: '鈴木', rank: 'A' };
      emitDbChange('players');

      await waitFor(() => expect(screen.getByLabelText('級')).toHaveValue('A'), WAIT);
      expect(nameInput()).toHaveValue('佐藤');
      expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument();

      // 編集を始めたときの値は変えずに送る（ここで今の値に変えると，気付かないまま上書きする）
      await user.click(submitButton());
      await waitFor(() => expect(patchCount()).toBe(1));
      expect(lastBody()).toMatchObject({ name: '佐藤', rank: 'A', expected: { name: '山田', rank: 'A' } });
    });

    test('区分の選択肢の変更も反映する', async () => {
      await renderEdit();
      vi.mocked(fetch).mockImplementation(async (url) =>
        (String(url) === '/api/grade-options' ? okRes([{ id: 'g1', label: '新しい区分' }]) : okRes(saved)) as never,
      );
      emitDbChange('grade_options');
      expect(await screen.findByRole('option', { name: '新しい区分' }, WAIT)).toBeInTheDocument();
    });

    test('取り直しに失敗しても表示と入力を残し，削除されていたら「選手が見つかりません」にする', async () => {
      const { user } = await renderEdit();
      await retype(user, nameInput(), '佐藤');
      const getCount = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === PLAYER_PATH).length;
      const before = getCount();

      respondGet = () => ngRes(500);
      emitDbChange('players');
      await waitFor(() => expect(getCount()).toBe(before + 1), WAIT);
      await act(async () => {});
      expect(nameInput()).toHaveValue('佐藤');

      respondGet = () => ngRes(404);
      emitDbChange('players');
      expect(await screen.findByText('選手が見つかりません', undefined, WAIT)).toBeInTheDocument();
    });
  });

  describe('保存の衝突', () => {
    test('409 なら入力を残して保存済みの値を欄のそばに出し，もう一度保存すると自分の値で保存する', async () => {
      const { user } = await renderEdit();
      await retype(user, nameInput(), '佐藤');
      saved = { ...SAVED, name: '鈴木', rank: 'A' };
      respondPatch = () => conflictRes({ name: '鈴木' });
      await user.click(submitButton());

      expect(await screen.findByText(EDIT_CONFLICT_MESSAGES.notSaved)).toBeInTheDocument();
      expect(nameInput().closest('form > div')).toHaveTextContent('保存済みの内容: 鈴木');
      expect(screen.getAllByText(/^保存済みの内容/)).toHaveLength(1);
      expect(nameInput()).toHaveValue('佐藤');
      // 変えていない欄は最新に合わせる
      expect(screen.getByLabelText('級')).toHaveValue('A');
      expect(push).not.toHaveBeenCalled();
      expect(lastBody().expected.name).toBe('山田');

      respondPatch = () => okRes(saved);
      await user.click(screen.getByRole('button', { name: '更新' }));
      await waitFor(() => expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/players`));
      expect(lastBody()).toMatchObject({ name: '佐藤', rank: 'A', expected: { name: '鈴木', rank: 'A' } });
    });

    test('知らせた後に編集を始めたときの値へ戻すと，自分の変更として保存する', async () => {
      const { user } = await renderEdit();
      await retype(user, nameInput(), '佐藤');
      saved = { ...SAVED, name: '鈴木' };
      respondPatch = () => conflictRes({ name: '鈴木' });
      await user.click(submitButton());
      await screen.findByText(EDIT_CONFLICT_MESSAGES.notSaved);

      await retype(user, nameInput(), '山田');
      expect(nameInput()).toHaveValue('山田');
      respondPatch = () => okRes(saved);
      await user.click(submitButton());
      await waitFor(() => expect(patchCount()).toBe(2));
      expect(lastBody()).toMatchObject({ name: '山田', expected: { name: '鈴木' } });
    });

    test('知らせた後にさらに別の値で保存されていたら，2 回目もまた知らせた値と比べる', async () => {
      const { user } = await renderEdit();
      await retype(user, nameInput(), '佐藤');
      saved = { ...SAVED, name: '鈴木' };
      respondPatch = () => conflictRes({ name: '鈴木' });
      await user.click(submitButton());
      await screen.findByText(EDIT_CONFLICT_MESSAGES.notSaved);

      saved = { ...SAVED, name: '高橋' };
      emitDbChange('players');
      await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
      respondPatch = () => conflictRes({ name: '高橋' });
      await user.click(screen.getByRole('button', { name: '更新' }));

      await waitFor(() => expect(patchCount()).toBe(2));
      expect(lastBody().expected.name).toBe('鈴木');
      expect(await screen.findByText('保存済みの内容: 高橋')).toBeInTheDocument();
    });

    test('ゲストから外されて止まったら，ゲスト・会名とも保存済みの内容を出し，2 回目はゲストに戻して自分の会名を保存する', async () => {
      const { user } = await renderEdit();
      await retype(user, orgNameInput(), 'B会');
      saved = { ...SAVED, is_guest: false, guest_org_name: null } as never;
      respondPatch = () => conflictRes({ isGuest: false, guestOrgName: null });
      await user.click(submitButton());

      expect(await screen.findByText(EDIT_CONFLICT_MESSAGES.notSaved)).toBeInTheDocument();
      expect(screen.getByText('保存済みの内容: ゲストではない')).toBeInTheDocument();
      expect(screen.getByText('保存済みの内容: （空欄）')).toBeInTheDocument();
      expect(orgNameInput()).toHaveValue('B会');

      respondPatch = () => okRes(saved);
      await user.click(screen.getByRole('button', { name: '更新' }));
      await waitFor(() => expect(patchCount()).toBe(2));
      expect(lastBody()).toMatchObject({
        isGuest: true,
        guestOrgName: 'B会',
        expected: { isGuest: false, guestOrgName: '' },
      });
    });

    test('ゲストを外す保存で会名がぶつかったら，会名の保存済みの内容を出す', async () => {
      const { user } = await renderEdit();
      await user.click(guestCheckbox());
      saved = { ...SAVED, guest_org_name: 'C会' };
      respondPatch = () => conflictRes({ guestOrgName: 'C会' });
      await user.click(submitButton());

      expect(await screen.findByText('保存済みの内容: 所属かるた会名 C会')).toBeInTheDocument();
      expect(guestCheckbox()).not.toBeChecked();

      respondPatch = () => okRes(saved);
      await user.click(screen.getByRole('button', { name: '更新' }));
      await waitFor(() => expect(patchCount()).toBe(2));
      expect(lastBody()).toMatchObject({ isGuest: false, expected: { isGuest: true, guestOrgName: 'C会' } });
    });
  });

  describe('会名の入力中に，ほかの人がゲストを外したとき', () => {
    async function removeGuestWhileTyping(before: typeof SAVED) {
      saved = before;
      const { user } = await renderEdit();
      await retype(user, orgNameInput(), 'B会');
      saved = { ...before, is_guest: false, guest_org_name: null } as never;
      emitDbChange('players');
      await waitFor(() => expect(guestCheckbox()).not.toBeChecked(), WAIT);
      return user;
    }

    test('入力した会名を残して案内を出す．チェックを入れ直すと案内が消え，ゲストとして保存に出す', async () => {
      const user = await removeGuestWhileTyping(SAVED);
      expect(screen.getByText(EDIT_CONFLICT_MESSAGES.guestRemoved)).toBeInTheDocument();
      expect(orgNameInput()).toHaveValue('B会');

      await user.click(guestCheckbox());
      expect(screen.queryByText(EDIT_CONFLICT_MESSAGES.guestRemoved)).not.toBeInTheDocument();
      expect(orgNameInput()).toHaveValue('B会');

      await user.click(submitButton());
      await waitFor(() => expect(patchCount()).toBe(1));
      expect(lastBody()).toMatchObject({ isGuest: true, guestOrgName: 'B会', expected: { isGuest: false } });
    });

    test('元の会名が空のゲストでも，入力した会名を残して案内を出す', async () => {
      await removeGuestWhileTyping({ ...SAVED, guest_org_name: null } as never);
      expect(screen.getByText(EDIT_CONFLICT_MESSAGES.guestRemoved)).toBeInTheDocument();
      expect(orgNameInput()).toHaveValue('B会');
    });
  });

  test('ゲストでない選手に自分でゲストを付けて会名を入れ，外しただけなら，案内を出さず会名の欄を隠す', async () => {
    saved = { ...SAVED, is_guest: false, guest_org_name: '' };
    const { user } = await renderEdit();
    await user.click(guestCheckbox());
    await user.type(orgNameInput(), 'B会');
    await user.click(guestCheckbox());

    const expectNoNotice = () => {
      expect(guestCheckbox()).not.toBeChecked();
      expect(screen.queryByText(EDIT_CONFLICT_MESSAGES.guestRemoved)).not.toBeInTheDocument();
      expect(screen.queryByLabelText('所属かるた会名')).not.toBeInTheDocument();
    };
    expectNoNotice();

    // ほかの人が別の欄を保存して取り直しても，案内は出ない
    saved = { ...saved, rank: 'A' };
    emitDbChange('players');
    await waitFor(() => expect(screen.getByLabelText('級')).toHaveValue('A'), WAIT);
    expectNoNotice();
  });

  test('自分でゲストのチェックを外したときは，案内を出さず会名の欄を隠す', async () => {
    const { user } = await renderEdit();
    await retype(user, orgNameInput(), 'B会');
    await user.click(guestCheckbox());
    expect(screen.queryByText(EDIT_CONFLICT_MESSAGES.guestRemoved)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('所属かるた会名')).not.toBeInTheDocument();
  });
});

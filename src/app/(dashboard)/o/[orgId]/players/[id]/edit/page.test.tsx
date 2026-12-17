import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { ORG_ID_HEADER } from '@/constants/org';
import { renderWithAuth } from '@/test-utils/auth';

const push = vi.fn();
const replace = vi.fn();
/** useParams が返す値（テストごとに id を差し替えて再取得を再現する） */
const params = { id: 'p1' };

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  useParams: () => params,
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

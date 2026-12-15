import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// useSession は AuthProvider 内でのみ動作するため、role を持つセッションを返すようモックする
const mockSession = {
  userId: 'me',
  orgId: 'org1',
  role: 'admin' as const,
  email: 'me@example.com',
};

vi.mock('@/contexts/auth-context', () => ({
  useSession: () => mockSession,
}));

import { AUTH_MESSAGES, MEMBER_MESSAGES } from '@/constants/messages';

import MembersPage from './page';

/**
 * 特性化テスト（characterization test）
 * 現状の表示挙動をそのまま固定する。
 */

const sampleMembers = [
  { id: 'me', email: 'me@example.com', role: 'admin', createdAt: '2026-01-01' },
  { id: 'u2', email: 'editor@example.com', role: 'editor', createdAt: '2026-01-02' },
];

function okRes(data: unknown) {
  return { ok: true, json: async () => data };
}

describe('MembersPage（特性化テスト）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('ロード中は「読み込み中...」が表示される', () => {
    // fetch を未解決のまま保留させ、ローディング表示を観測する
    (fetch as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));

    render(<MembersPage />);

    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
  });

  test('ロード後にメンバーの email が表示され、ローディングが消える', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes(sampleMembers));

    render(<MembersPage />);

    await waitFor(() =>
      expect(screen.getByText('editor@example.com')).toBeInTheDocument(),
    );
    expect(screen.getByText('me@example.com')).toBeInTheDocument();
    expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument();
    // apiFetch 経由になったため x-org-id ヘッダ付きの第 2 引数が付く
    expect(fetch).toHaveBeenCalledWith('/api/members', expect.anything());
  });

  test('権限が無いロールではアクセス不可メッセージが表示される', () => {
    mockSession.role = 'editor' as never;
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes(sampleMembers));

    render(<MembersPage />);

    expect(
      screen.getByText('この機能にアクセスする権限がありません。'),
    ).toBeInTheDocument();

    // 後続テストへ影響しないよう admin に戻す
    mockSession.role = 'admin' as never;
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」＋ Issue #174）: 権限変更・削除の API は対象 0 件で 404 を返す．
 * 画面は 404（別の端末で既に外された等で一覧が古い）を一覧の取り直しで扱い，
 * それ以外の失敗は API のエラー本文（無ければ定型文）を，通信エラーは networkError を表示する．
 */
describe('MembersPage の権限変更・削除', () => {
  const fetchMock = vi.fn();
  /** 変更 API（/api/members/[id]）の応答．テストごとに差し替える */
  let changeResponse: () => Promise<unknown>;

  function listCalls() {
    return fetchMock.mock.calls.filter(([url]) => url === '/api/members');
  }

  function changeCalls() {
    return fetchMock.mock.calls.filter(([url]) => url === '/api/members/u2');
  }

  function jsonRes(status: number, body: unknown) {
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  }

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/members') return Promise.resolve(okRes(sampleMembers));
      return changeResponse();
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('confirm', vi.fn(() => true));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderLoaded() {
    const user = userEvent.setup();
    render(<MembersPage />);
    await screen.findByText('editor@example.com');
    expect(listCalls()).toHaveLength(1);
    return user;
  }

  async function changeRole(user: ReturnType<typeof userEvent.setup>) {
    const row = screen.getByText('editor@example.com').closest('tr') as HTMLElement;
    await user.selectOptions(within(row).getByRole('combobox'), 'viewer');
  }

  async function clickDelete(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: '削除' }));
  }

  describe.each([
    ['権限変更', changeRole, 'PATCH', MEMBER_MESSAGES.roleChangeFailed],
    ['削除', clickDelete, 'DELETE', MEMBER_MESSAGES.deleteFailed],
  ] as const)('%s', (_label, act, method, fallback) => {
    test('成功（200）なら一覧を取り直し，エラーを表示しない', async () => {
      changeResponse = async () => jsonRes(200, { success: true });
      const user = await renderLoaded();

      await act(user);

      await waitFor(() => expect(listCalls()).toHaveLength(2));
      expect(changeCalls()).toHaveLength(1);
      expect(changeCalls()[0][1]).toMatchObject({ method });
      expect(screen.queryByText(fallback)).not.toBeInTheDocument();
    });

    test('404（既に外された等）ならエラーを出さず一覧を取り直す', async () => {
      changeResponse = async () => jsonRes(404, { error: 'メンバーが見つかりません' });
      const user = await renderLoaded();

      await act(user);

      await waitFor(() => expect(listCalls()).toHaveLength(2));
      expect(screen.queryByText('メンバーが見つかりません')).not.toBeInTheDocument();
      expect(screen.queryByText(fallback)).not.toBeInTheDocument();
    });

    test('500 なら API のエラー本文を表示し，一覧は取り直さない', async () => {
      changeResponse = async () => jsonRes(500, { error: 'サーバーで問題が発生しました' });
      const user = await renderLoaded();

      await act(user);

      expect(await screen.findByText('サーバーで問題が発生しました')).toBeInTheDocument();
      expect(listCalls()).toHaveLength(1);
    });

    test('500 でエラー本文が無ければ定型文を表示する', async () => {
      changeResponse = async () => ({
        ok: false,
        status: 500,
        json: async () => {
          throw new SyntaxError('not json');
        },
      });
      const user = await renderLoaded();

      await act(user);

      expect(await screen.findByText(fallback)).toBeInTheDocument();
      expect(listCalls()).toHaveLength(1);
    });

    test('400 の error 本文も表示する', async () => {
      changeResponse = async () => jsonRes(400, { error: '権限が不正です' });
      const user = await renderLoaded();

      await act(user);

      expect(await screen.findByText('権限が不正です')).toBeInTheDocument();
    });

    test('通信エラーなら networkError を表示する', async () => {
      changeResponse = () => Promise.reject(new TypeError('Failed to fetch'));
      const user = await renderLoaded();

      await act(user);

      expect(await screen.findByText(AUTH_MESSAGES.networkError)).toBeInTheDocument();
      expect(listCalls()).toHaveLength(1);
    });

    test('次の操作を始めるとエラー表示が消える', async () => {
      changeResponse = () => Promise.reject(new TypeError('Failed to fetch'));
      const user = await renderLoaded();
      await act(user);
      expect(await screen.findByText(AUTH_MESSAGES.networkError)).toBeInTheDocument();

      // 次の操作は応答を保留させ，送信開始の時点でエラーが消えることを確かめる
      changeResponse = () => new Promise(() => {});
      await clickDelete(user);

      await waitFor(() =>
        expect(screen.queryByText(AUTH_MESSAGES.networkError)).not.toBeInTheDocument(),
      );
    });
  });

  test('削除の確認でキャンセルしたら API を呼ばない', async () => {
    vi.stubGlobal('confirm', vi.fn(() => false));
    changeResponse = async () => jsonRes(200, { success: true });
    const user = await renderLoaded();

    await clickDelete(user);

    expect(changeCalls()).toHaveLength(0);
    expect(listCalls()).toHaveLength(1);
  });

  test('権限変更は選んだ role を本文に載せて送る', async () => {
    changeResponse = async () => jsonRes(200, { success: true });
    const user = await renderLoaded();

    await changeRole(user);

    await waitFor(() => expect(changeCalls()).toHaveLength(1));
    expect(JSON.parse(changeCalls()[0][1].body as string)).toEqual({ role: 'viewer' });
  });
});

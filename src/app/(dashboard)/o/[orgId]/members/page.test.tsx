import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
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

import { playersApiPath } from '@/constants/api';
import { AUTH_MESSAGES, MEMBER_MESSAGES } from '@/constants/messages';
import { createPlayer } from '@/test-utils/fixtures/player';

import MembersPage from './page';

/**
 * 特性化テスト（characterization test）
 * 現状の表示挙動をそのまま固定する。
 */

const sampleMembers = [
  { id: 'me', email: 'me@example.com', role: 'admin', createdAt: '2026-01-01', playerId: null, playerName: null },
  { id: 'u2', email: 'editor@example.com', role: 'editor', createdAt: '2026-01-02', playerId: null, playerName: null },
];

function okRes(data: unknown) {
  return { ok: true, json: async () => data };
}

/** メンバー一覧・選手一覧の取得に答える（それ以外は undefined） */
function listRes(url: string, members: unknown = sampleMembers, players: unknown = []) {
  if (url === '/api/members') return Promise.resolve(okRes(members));
  if (url === playersApiPath()) return Promise.resolve(okRes(players));
  return undefined;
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
    (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => listRes(url));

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
    (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => listRes(url));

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
      return listRes(url) ?? changeResponse();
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
    await user.selectOptions(within(row).getByRole('combobox', { name: 'editor@example.com の権限' }), 'viewer');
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

/**
 * 仕様（SPEC_01「メンバー管理画面」）: 招待では選手を必ず選ぶ．一覧の「選手」のプルダウンで設定・変更・解除し，
 * ほかの master / admin の行は名前だけを出す．未設定のメンバーがいる間は案内を出す．
 */
describe('MembersPage の選手の設定', () => {
  const yamada = createPlayer({ name: '山田' });
  const sato = createPlayer({ name: '佐藤' });
  const inactive = createPlayer({ name: '休会中', is_active: false });
  const guest = createPlayer({ name: 'ゲスト', is_guest: true });
  const PLAYERS = [yamada, sato, inactive, guest];

  const me = { id: 'me', email: 'me@example.com', role: 'admin', createdAt: '', playerId: null, playerName: null };
  const linkedMe = { ...me, playerId: sato.id, playerName: sato.name };
  const editor = { ...me, id: 'u2', email: 'editor@example.com', role: 'editor' };
  const linkedEditor = { ...editor, playerId: yamada.id, playerName: yamada.name };
  const otherMaster = { ...me, id: 'u3', email: 'master@example.com', role: 'master' };

  const fetchMock = vi.fn();
  let changeResponse: { ok: boolean; status: number; json: () => Promise<unknown> };

  async function renderWith(members: unknown[], players: unknown = PLAYERS) {
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      init?.method ? Promise.resolve(changeResponse) : listRes(url, members, players),
    );
    const user = userEvent.setup();
    render(<MembersPage />);
    await screen.findByRole('table');
    return user;
  }

  /** 送信（PATCH・POST）の [URL, メソッド, 本文] */
  function sent() {
    return fetchMock.mock.calls
      .filter(([, init]) => init?.method)
      .map(([url, init]) => [url, init.method, JSON.parse(init.body)]);
  }

  const playerSelect = (email: string) => screen.getByRole('combobox', { name: `${email} の選手` });
  const optionNames = (select: HTMLElement) =>
    within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);

  beforeEach(() => {
    fetchMock.mockReset();
    changeResponse = { ok: true, status: 200, json: async () => ({ success: true }) };
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test('選択肢からゲストと他のメンバーに設定済みの選手を除き，非アクティブの選手は出す', async () => {
    await renderWith([me, linkedEditor]);
    await waitFor(() => expect(optionNames(playerSelect('me@example.com'))).toEqual(['未設定', '佐藤', '休会中']));
    expect(optionNames(playerSelect('editor@example.com'))).toEqual(['未設定', '山田', '佐藤', '休会中']);
    expect(playerSelect('editor@example.com')).toHaveValue(yamada.id);
    expect(optionNames(screen.getByRole('combobox', { name: '選手' }))).toEqual(['選んでください', '佐藤', '休会中']);
  });

  test('プルダウンで設定・解除する（解除は playerId: null）', async () => {
    const user = await renderWith([me, linkedEditor]);
    await within(playerSelect('me@example.com')).findByRole('option', { name: '佐藤' });

    await user.selectOptions(playerSelect('me@example.com'), '佐藤');
    await user.selectOptions(playerSelect('editor@example.com'), '未設定');

    expect(sent()).toEqual([
      ['/api/members/me', 'PATCH', { playerId: sato.id }],
      ['/api/members/u2', 'PATCH', { playerId: null }],
    ]);
  });

  test('設定に失敗したら API のエラー本文を表示する', async () => {
    changeResponse = { ok: false, status: 409, json: async () => ({ error: MEMBER_MESSAGES.playerTaken }) };
    const user = await renderWith([me, editor]);
    await within(playerSelect('editor@example.com')).findByRole('option', { name: '佐藤' });
    await user.selectOptions(playerSelect('editor@example.com'), '佐藤');
    expect(await screen.findByText(MEMBER_MESSAGES.playerTaken)).toBeInTheDocument();
  });

  test('ほかのマスターの行は名前だけを出し，本人が設定することを案内する', async () => {
    await renderWith([linkedMe, otherMaster]);
    const row = screen.getByText('master@example.com').closest('tr') as HTMLElement;
    expect(within(row).queryByRole('combobox')).toBeNull();
    expect(within(row).getByText('未設定')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/（1 人）.*本人が設定します/);
  });

  test('未設定のメンバーの人数を案内し，全員設定済みなら出さない', async () => {
    await renderWith([me, editor]);
    expect(screen.getByRole('status')).toHaveTextContent('選手が未設定のメンバーがいます（2 人）');
    expect(screen.getByRole('status')).not.toHaveTextContent('本人が設定します');
    cleanup();

    await renderWith([linkedMe, linkedEditor]);
    expect(screen.queryByRole('status')).toBeNull();
  });

  test('招待は選手を選ぶまで送れず，選んだ選手を本文に載せる', async () => {
    changeResponse = { ok: true, status: 201, json: async () => ({ success: true, invited: true }) };
    const user = await renderWith([me]);
    const select = screen.getByRole('combobox', { name: '選手' });
    await within(select).findByRole('option', { name: '山田' });
    await user.type(screen.getByLabelText('メールアドレス'), 'new@example.com');

    await user.click(screen.getByRole('button', { name: '招待する' }));
    expect(sent()).toEqual([]);

    await user.selectOptions(select, '山田');
    await user.click(screen.getByRole('button', { name: '招待する' }));

    expect(await screen.findByText('招待メールを送信しました')).toBeInTheDocument();
    expect(sent()).toEqual([
      ['/api/members', 'POST', { email: 'new@example.com', role: 'editor', playerId: yamada.id }],
    ]);
    expect(select).toHaveValue('');
  });

  /** 招待フォームに入力して送る */
  async function submitInvite(user: ReturnType<typeof userEvent.setup>) {
    const select = screen.getByRole('combobox', { name: '選手' });
    await within(select).findByRole('option', { name: '山田' });
    await user.type(screen.getByLabelText('メールアドレス'), 'new@example.com');
    await user.selectOptions(select, '山田');
    await user.click(screen.getByRole('button', { name: '招待する' }));
  }

  test('登録済みの人を追加したら「メンバーに追加しました」と出し，招待メールを送ったとは出さない', async () => {
    changeResponse = { ok: true, status: 201, json: async () => ({ success: true, invited: false }) };
    const user = await renderWith([me]);

    await submitInvite(user);

    expect(await screen.findByText('メンバーに追加しました')).toBeInTheDocument();
    expect(screen.queryByText('招待メールを送信しました')).toBeNull();
    expect(screen.getByLabelText('メールアドレス')).toHaveValue('');
  });

  /** SPEC_01「招待に失敗したとき（API のエラー・通信エラー）」: エラーを出し，入力を残したまま再送信できる */
  const notJson = async () => {
    throw new SyntaxError('Unexpected token < in JSON');
  };
  test.each<[string, () => Promise<unknown>, string]>([
    [
      'API のエラー（409・既にメンバー）',
      async () => ({ ok: false, status: 409, json: async () => ({ error: MEMBER_MESSAGES.alreadyMember }) }),
      MEMBER_MESSAGES.alreadyMember,
    ],
    [
      'API のエラー（本文に error が無い）',
      async () => ({ ok: false, status: 500, json: async () => ({}) }),
      MEMBER_MESSAGES.inviteFailed,
    ],
    [
      'API のエラー（本文が JSON でない）',
      async () => ({ ok: false, status: 502, json: notJson }),
      MEMBER_MESSAGES.inviteFailed,
    ],
    [
      '通信エラー（応答が届かない）',
      () => Promise.reject(new TypeError('Failed to fetch')),
      AUTH_MESSAGES.networkError,
    ],
    [
      '通信エラー（成功応答の本文を読めない）',
      async () => ({ ok: true, status: 201, json: notJson }),
      AUTH_MESSAGES.networkError,
    ],
  ])('招待の失敗: %s ならエラーを出し，入力を残したまま再送信できる', async (_name, fail, expected) => {
    const user = await renderWith([me]);
    // 1 回目の送信は，「送信中...」を確かめるまで応答を保留してから失敗させる
    let respond = () => {};
    const held = new Promise<void>((resolve) => {
      respond = resolve;
    });
    let posts = 0;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (!init?.method) return listRes(url, [me], PLAYERS);
      posts += 1;
      return posts === 1 ? held.then(fail) : Promise.resolve(changeResponse);
    });
    await user.selectOptions(screen.getByLabelText('権限'), 'viewer');

    await submitInvite(user);
    expect(screen.getByRole('button', { name: '送信中...' })).toBeDisabled();
    respond();

    // 「送信中...」のまま止まらず，エラーが出て，もう一度押せる
    expect(await screen.findByRole('button', { name: '招待する' })).toBeEnabled();
    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(screen.queryByText(MEMBER_MESSAGES.invited)).toBeNull();
    expect(screen.queryByText(MEMBER_MESSAGES.added)).toBeNull();
    expect(screen.getByLabelText('メールアドレス')).toHaveValue('new@example.com');
    expect(screen.getByLabelText('権限')).toHaveValue('viewer');
    expect(screen.getByRole('combobox', { name: '選手' })).toHaveValue(yamada.id);

    // 入力し直さずに押すと同じ内容が送られ，成功したらエラーは消える
    changeResponse = { ok: true, status: 201, json: async () => ({ success: true, invited: true }) };
    await user.click(screen.getByRole('button', { name: '招待する' }));

    expect(await screen.findByText(MEMBER_MESSAGES.invited)).toBeInTheDocument();
    expect(screen.queryByText(expected)).toBeNull();
    const request = ['/api/members', 'POST', { email: 'new@example.com', role: 'viewer', playerId: yamada.id }];
    expect(sent()).toEqual([request, request]);
  });

  test('選べる選手がいなければ，先に選手管理で登録するよう案内する', async () => {
    await renderWith([me], [guest]);
    expect(await screen.findByText(/選べる選手がいません。先に「選手管理」で選手を登録/)).toBeInTheDocument();
  });

  test('選手の一覧を取得できなくても，設定済みの選手名は出す', async () => {
    fetchMock.mockImplementation((url: string) =>
      url === playersApiPath() ? Promise.resolve({ ok: false, status: 500 }) : listRes(url, [me, linkedEditor]),
    );
    render(<MembersPage />);
    expect(await screen.findByText(MEMBER_MESSAGES.playersFetchFailed)).toBeInTheDocument();
    expect(await screen.findByRole('combobox', { name: 'editor@example.com の選手' })).toHaveDisplayValue('山田');
    expect(screen.queryByText(/選べる選手がいません/)).toBeNull();
  });
});

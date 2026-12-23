import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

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
  ] as const)('%s', (_label, operate, method, fallback) => {
    test('成功（200）なら一覧を取り直し，エラーを表示しない', async () => {
      changeResponse = async () => jsonRes(200, { success: true });
      const user = await renderLoaded();

      await operate(user);

      await waitFor(() => expect(listCalls()).toHaveLength(2));
      expect(changeCalls()).toHaveLength(1);
      expect(changeCalls()[0][1]).toMatchObject({ method });
      expect(screen.queryByText(fallback)).not.toBeInTheDocument();
    });

    test('404（既に外された等）ならエラーを出さず一覧を取り直す', async () => {
      changeResponse = async () => jsonRes(404, { error: 'メンバーが見つかりません' });
      const user = await renderLoaded();

      await operate(user);

      await waitFor(() => expect(listCalls()).toHaveLength(2));
      expect(screen.queryByText('メンバーが見つかりません')).not.toBeInTheDocument();
      expect(screen.queryByText(fallback)).not.toBeInTheDocument();
    });

    test('500 なら API のエラー本文を表示し，一覧は取り直さない', async () => {
      changeResponse = async () => jsonRes(500, { error: 'サーバーで問題が発生しました' });
      const user = await renderLoaded();

      await operate(user);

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

      await operate(user);

      expect(await screen.findByText(fallback)).toBeInTheDocument();
      expect(listCalls()).toHaveLength(1);
    });

    test('400 の error 本文も表示する', async () => {
      changeResponse = async () => jsonRes(400, { error: '権限が不正です' });
      const user = await renderLoaded();

      await operate(user);

      expect(await screen.findByText('権限が不正です')).toBeInTheDocument();
    });

    test('通信エラーなら networkError を表示する', async () => {
      changeResponse = () => Promise.reject(new TypeError('Failed to fetch'));
      const user = await renderLoaded();

      await operate(user);

      expect(await screen.findByText(AUTH_MESSAGES.networkError)).toBeInTheDocument();
      expect(listCalls()).toHaveLength(1);
    });

    test('次の操作を始めるとエラー表示が消える', async () => {
      changeResponse = () => Promise.reject(new TypeError('Failed to fetch'));
      const user = await renderLoaded();
      await operate(user);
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

  test('権限変更は，選んだ role と，画面に見えていた変更前の権限（currentRole）を送る', async () => {
    changeResponse = async () => jsonRes(200, { success: true });
    const user = await renderLoaded();

    await changeRole(user);

    await waitFor(() => expect(changeCalls()).toHaveLength(1));
    expect(JSON.parse(changeCalls()[0][1].body as string)).toEqual({ role: 'viewer', currentRole: 'editor' });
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

/** 仕様: SPEC_01「メンバー管理画面」・SPEC_02「マスターの昇格・降格」 */
describe('MembersPage のマスターの昇格・降格', () => {
  type Row = (typeof sampleMembers)[number];
  type Res = { ok: boolean; status: number; json: () => Promise<unknown> };

  const row = (id: string, role: string): Row => ({
    id,
    email: `${id}@example.com`,
    role,
    createdAt: '',
    playerId: null,
    playerName: null,
  });
  const me = row('me', 'master');
  const other = row('other', 'master');
  const editor = row('editor', 'editor');
  const viewer = row('viewer', 'viewer');

  const res = (status: number, body: unknown): Res => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  const SUCCESS = res(200, { success: true });

  function deferred() {
    let resolve!: (value: Res) => void;
    const promise = new Promise<Res>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  const fetchMock = vi.fn();
  /** 一覧の取得・変更の送信への応答．呼ばれた時点の関数で答える */
  let respondList: () => Promise<Res>;
  let respondChange: () => Promise<Res>;

  const listCount = () => fetchMock.mock.calls.filter(([url]) => url === '/api/members').length;
  const sent = () =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method)
      .map(([url, init]) => [url, init.method, init.body && JSON.parse(init.body)]);

  const roleSelect = (member: Row) => screen.getByRole('combobox', { name: `${member.email} の権限` });
  const queryRoleSelect = (member: Row) => screen.queryByRole('combobox', { name: `${member.email} の権限` });
  const rowOf = (member: Row) => screen.getByText(member.email).closest('tr') as HTMLElement;

  async function renderWith(members: Row[], role: 'master' | 'admin' = 'master') {
    mockSession.role = role as never;
    respondList = async () => res(200, members);
    const user = userEvent.setup();
    render(<MembersPage />);
    await screen.findByRole('table');
    return user;
  }

  /** 待っている処理（応答の反映）を進める */
  const flush = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));

  beforeEach(() => {
    vi.clearAllMocks();
    respondChange = async () => SUCCESS;
    fetchMock.mockReset();
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method) return respondChange();
      return url === '/api/members' ? respondList() : Promise.resolve(res(200, []));
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('confirm', vi.fn(() => true));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    router.refresh.mockReset();
    mockSession.role = 'admin' as never;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('プルダウンの表示', () => {
    test('マスター・編集メンバー・閲覧メンバーから選べ，管理者は選べない', async () => {
      await renderWith([me, other, editor, viewer]);
      for (const member of [me, other, editor, viewer]) {
        const options = within(roleSelect(member)).getAllByRole('option');
        expect(options.map((o) => o.textContent)).toEqual(['マスター', '編集メンバー', '閲覧メンバー']);
        expect(roleSelect(member)).toHaveValue(member.role);
      }
    });

    test.each(['master', 'admin'] as const)(
      'マスターが 1 人だけなら，その行は権限の名前だけを出す（操作者が %s）',
      async (role) => {
        await renderWith([row('boss', 'admin'), me, editor], role);
        expect(queryRoleSelect(me)).toBeNull();
        expect(within(rowOf(me)).getByText('マスター')).toBeInTheDocument();
        expect(roleSelect(editor)).toBeEnabled();
      },
    );

    test('管理者の行は，自分の行でも権限の名前だけを出す', async () => {
      await renderWith([row('me', 'admin'), row('boss', 'admin'), other], 'admin');
      for (const id of ['me', 'boss']) {
        const target = row(id, 'admin');
        expect(queryRoleSelect(target)).toBeNull();
        expect(within(rowOf(target)).getByText('管理者')).toBeInTheDocument();
      }
    });

    test('削除のボタンは編集メンバー・閲覧メンバーの行だけに出す', async () => {
      await renderWith([me, other, row('boss', 'admin'), editor, viewer]);
      const deletable = [me, other, row('boss', 'admin'), editor, viewer].filter((m) =>
        within(rowOf(m)).queryByRole('button', { name: '削除' }),
      );
      expect(deletable).toEqual([editor, viewer]);
    });

    test('招待で選べる権限は編集メンバー・閲覧メンバーだけ', async () => {
      await renderWith([me]);
      const options = within(screen.getByLabelText('権限')).getAllByRole('option');
      expect(options.map((o) => o.textContent)).toEqual(['編集メンバー', '閲覧メンバー']);
    });
  });

  describe('確認ダイアログ', () => {
    const PROMOTION_WARNING = 'この人は、あなたを含むほかのマスターの権限も変更できるようになります。';
    const cases: [string, Row, string, string, RegExp, string][] = [
      ['昇格', editor, 'マスター', 'マスターに変更', new RegExp(`editor@example.com.*${PROMOTION_WARNING}`), 'マスターにする'],
      ['ほかのマスターの降格', other, '閲覧メンバー', 'マスターから変更', /other@example.com.*閲覧メンバーに変更/, '変更する'],
      ['自分が降りる', me, '編集メンバー', 'マスターを降りる', /自分の権限を編集メンバーに変更/, 'マスターを降りる'],
    ];
    const ROLE_VALUES: Record<string, string> = { マスター: 'master', 編集メンバー: 'editor', 閲覧メンバー: 'viewer' };

    test.each(cases)('%s: 確認するまで送らず，確定したら 1 回送る', async (_l, member, label, title, message, confirm) => {
      const user = await renderWith([me, other, editor]);

      await user.selectOptions(roleSelect(member), label);

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByRole('heading', { name: title })).toBeInTheDocument();
      expect(dialog).toHaveTextContent(message);
      expect(sent()).toEqual([]);

      await user.click(within(dialog).getByRole('button', { name: confirm }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(sent()).toEqual([
        [`/api/members/${member.id}`, 'PATCH', { role: ROLE_VALUES[label], currentRole: member.role }],
      ]);
    });

    test.each(cases)('%s: キャンセルしたら送らず，表示は元の権限のまま', async (_l, member, label) => {
      const user = await renderWith([me, other, editor]);

      await user.selectOptions(roleSelect(member), label);
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'キャンセル' }));

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(sent()).toEqual([]);
      expect(roleSelect(member)).toHaveValue(member.role);
      expect(roleSelect(member)).toBeEnabled();
    });

    test('Esc 等でダイアログが閉じたときもキャンセルとして扱う', async () => {
      const user = await renderWith([me, other, editor]);
      await user.selectOptions(roleSelect(editor), 'マスター');

      fireEvent(screen.getByRole('dialog'), new Event('close'));

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(sent()).toEqual([]);
      expect(roleSelect(editor)).toHaveValue('editor');
    });

    test('編集メンバーと閲覧メンバーの切り替えは確認を挟まない', async () => {
      const user = await renderWith([me, editor, viewer]);
      await user.selectOptions(roleSelect(viewer), '編集メンバー');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(sent()).toEqual([['/api/members/viewer', 'PATCH', { role: 'editor', currentRole: 'viewer' }]]);
    });
  });

  async function stepDown(user: ReturnType<typeof userEvent.setup>) {
    await user.selectOptions(roleSelect(me), '閲覧メンバー');
    await user.click(screen.getByRole('button', { name: 'マスターを降りる' }));
  }

  describe('自分がマスターを降りた後', () => {
    test('対戦履歴へ移り，ヘッダー等の権限を取り直す．使えなくなった一覧の API は呼ばない', async () => {
      const user = await renderWith([me, other]);

      await stepDown(user);

      await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
      expect(router.replace.mock.calls).toEqual([['/o/org1/history']]);
      expect(listCount()).toBe(1);
    });

    test('拒否されたら移動せず，エラーを出す', async () => {
      respondChange = async () => res(409, { error: MEMBER_MESSAGES.lastMaster });
      const user = await renderWith([me, other]);

      await stepDown(user);

      expect(await screen.findByText(MEMBER_MESSAGES.lastMaster)).toBeInTheDocument();
      expect(router.replace).not.toHaveBeenCalled();
    });

    test('ほかの人の権限を変えたときは移動しない', async () => {
      const user = await renderWith([me, other]);
      await user.selectOptions(roleSelect(other), '編集メンバー');
      await user.click(screen.getByRole('button', { name: '変更する' }));
      await waitFor(() => expect(listCount()).toBe(2));
      expect(router.replace).not.toHaveBeenCalled();
    });
  });

  describe('409・403 で拒否されたとき', () => {
    const player = createPlayer({ name: '山田' });

    const operations: [string, (user: ReturnType<typeof userEvent.setup>) => Promise<void>][] = [
      ['権限の変更', (user) => user.selectOptions(roleSelect(editor), '閲覧メンバー')],
      [
        '選手の設定',
        async (user) => {
          const select = screen.getByRole('combobox', { name: 'editor@example.com の選手' });
          await within(select).findByRole('option', { name: '山田' });
          await user.selectOptions(select, '山田');
        },
      ],
      ['削除', (user) => user.click(within(rowOf(editor)).getByRole('button', { name: '削除' }))],
    ];
    const rejections = operations.flatMap(([label, operate]) =>
      [409, 403].map((status) => [label, status, operate] as const),
    );

    beforeEach(() => {
      fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        if (init?.method) return respondChange();
        return url === '/api/members' ? respondList() : Promise.resolve(res(200, [player]));
      });
    });

    test.each(rejections)('%s（%i）: エラーを出したまま，一覧と自分の権限を取り直す', async (_l, status, operate) => {
      const user = await renderWith([me, other, editor]);
      respondChange = async () => res(status, { error: '拒否の理由' });
      respondList = async () => res(200, [me, other, { ...editor, role: 'master' }]);

      await operate(user);

      await waitFor(() => expect(roleSelect(editor)).toHaveValue('master'));
      expect(screen.getByText('拒否の理由')).toBeInTheDocument();
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(listCount()).toBe(2);
      expect(roleSelect(editor)).toBeEnabled();
    });

    test.each<[string, () => Promise<Res>]>([
      ['通信エラー', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['500', async () => res(500, { error: '一覧の取得に失敗' })],
      ['403', async () => res(403, { error: '一覧は見られません' })],
    ])('一覧の取り直しに失敗しても（%s），拒否の理由を出したまま操作できる状態に戻る', async (_l, failList) => {
      const user = await renderWith([me, editor]);
      respondChange = async () => res(409, { error: MEMBER_MESSAGES.roleChangedByOther });
      respondList = failList;

      await user.selectOptions(roleSelect(editor), '閲覧メンバー');
      await waitFor(() => expect(listCount()).toBe(2));
      await flush();

      expect(screen.getByText(MEMBER_MESSAGES.roleChangedByOther)).toBeInTheDocument();
      expect(screen.queryByText(AUTH_MESSAGES.networkError)).toBeNull();
      expect(roleSelect(editor)).toHaveValue('editor');
      expect(roleSelect(editor)).toBeEnabled();
    });

    test('自分が降格されていたら，権限がない旨の表示に変わる', async () => {
      const user = await renderWith([me, other, editor]);
      respondChange = async () => res(403, { error: MEMBER_MESSAGES.manageForbidden });
      // router.refresh で，レイアウトが配る権限が新しくなる
      router.refresh.mockImplementation(() => {
        mockSession.role = 'editor' as never;
      });

      await user.selectOptions(roleSelect(editor), '閲覧メンバー');

      expect(await screen.findByText('この機能にアクセスする権限がありません。')).toBeInTheDocument();
    });

    test('500 では取り直さない', async () => {
      const user = await renderWith([me, editor]);
      respondChange = async () => res(500, { error: 'サーバーのエラー' });
      await user.selectOptions(roleSelect(editor), '閲覧メンバー');
      expect(await screen.findByText('サーバーのエラー')).toBeInTheDocument();
      expect(router.refresh).not.toHaveBeenCalled();
      expect(listCount()).toBe(1);
    });
  });

  describe('変更中の無効化と，成功した変更の反映', () => {
    test('送信から一覧の取り直しが終わるまで全員の権限のプルダウンを止め，終わったら戻す', async () => {
      const user = await renderWith([me, other, editor, viewer]);
      const everyone = [me, other, editor, viewer];
      const change = deferred();
      const list = deferred();
      respondChange = () => change.promise;
      respondList = () => list.promise;

      await user.selectOptions(roleSelect(editor), '閲覧メンバー');
      for (const member of everyone) expect(roleSelect(member)).toBeDisabled();

      change.resolve(SUCCESS);
      await waitFor(() => expect(listCount()).toBe(2));
      // 取り直しを待つ間も止めたまま，新しい権限を出す
      await waitFor(() => expect(roleSelect(editor)).toHaveValue('viewer'));
      for (const member of everyone) expect(roleSelect(member)).toBeDisabled();

      list.resolve(res(200, [me, other, { ...editor, role: 'viewer' }, viewer]));
      await waitFor(() => expect(roleSelect(editor)).toBeEnabled());
      for (const member of everyone) expect(roleSelect(member)).toBeEnabled();
    });

    test.each<[string, () => Promise<Res>]>([
      ['通信エラー', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['404', async () => res(404, { error: 'メンバーが見つかりません' })],
      ['500', async () => res(500, {})],
    ])('変更に失敗しても（%s）プルダウンは使える状態に戻る', async (_l, fail) => {
      const user = await renderWith([me, editor]);
      respondChange = fail;
      await user.selectOptions(roleSelect(editor), '閲覧メンバー');
      await waitFor(() => expect(roleSelect(editor)).toBeEnabled());
      expect(roleSelect(editor)).toHaveValue('editor');
    });

    test('成功後の一覧の取り直しに失敗しても，新しい権限を出し，続けて変えるときはそれを currentRole で送る', async () => {
      const user = await renderWith([me, editor]);
      respondList = () => Promise.reject(new TypeError('Failed to fetch'));

      await user.selectOptions(roleSelect(editor), '閲覧メンバー');
      await waitFor(() => expect(roleSelect(editor)).toBeEnabled());
      expect(roleSelect(editor)).toHaveValue('viewer');
      expect(screen.queryByText(AUTH_MESSAGES.networkError)).toBeNull();

      await user.selectOptions(roleSelect(editor), '編集メンバー');
      await waitFor(() => expect(sent()).toHaveLength(2));
      expect(sent()[1][2]).toEqual({ role: 'editor', currentRole: 'viewer' });
    });
  });

  /** 最後に始めた取得だけを反映する．古い一覧が後から届いても，新しい表示を戻さない */
  describe('遅れて届いた古い一覧', () => {
    /** 削除の後の取り直しを保留させたまま，別の人の権限を変える */
    async function changeRoleWhileOldListIsPending(respondNewList: () => Promise<Res>) {
      const user = await renderWith([me, editor, viewer]);
      const oldList = deferred();
      respondList = () => oldList.promise;
      await user.click(within(rowOf(viewer)).getByRole('button', { name: '削除' }));
      await waitFor(() => expect(listCount()).toBe(2));

      respondList = respondNewList;
      await user.selectOptions(roleSelect(editor), '閲覧メンバー');
      await waitFor(() => expect(listCount()).toBe(3));
      return oldList;
    }
    const NEW_LIST = [me, { ...editor, role: 'viewer' }];

    test('新しい一覧を反映した後に古い一覧が届いても，表示を戻さない', async () => {
      const oldList = await changeRoleWhileOldListIsPending(async () => res(200, NEW_LIST));
      await waitFor(() => expect(screen.queryByText(viewer.email)).toBeNull());
      expect(roleSelect(editor)).toHaveValue('viewer');

      oldList.resolve(res(200, [me, editor, viewer]));
      await flush();

      expect(roleSelect(editor)).toHaveValue('viewer');
      expect(screen.queryByText(viewer.email)).toBeNull();
    });

    test('新しい一覧を待つ間に古い一覧が届いても反映せず，新しい一覧は反映する', async () => {
      const newList = deferred();
      const oldList = await changeRoleWhileOldListIsPending(() => newList.promise);

      oldList.resolve(res(200, [me, editor]));
      await flush();
      expect(roleSelect(editor)).toHaveValue('viewer');
      expect(screen.getByText(viewer.email)).toBeInTheDocument();

      newList.resolve(res(200, NEW_LIST));
      await waitFor(() => expect(screen.queryByText(viewer.email)).toBeNull());
      expect(roleSelect(editor)).toHaveValue('viewer');
    });

    test('応答は届き，本文を読んでいる間に新しい取得が始まった場合も，古い一覧を反映しない', async () => {
      const user = await renderWith([me, editor, viewer]);
      let readOldBody!: (value: unknown) => void;
      const readBody = vi.fn(
        () =>
          new Promise<unknown>((done) => {
            readOldBody = done;
          }),
      );
      respondList = async () => ({ ok: true, status: 200, json: readBody });
      await user.click(within(rowOf(viewer)).getByRole('button', { name: '削除' }));
      await waitFor(() => expect(readBody).toHaveBeenCalled());

      respondList = async () => res(200, NEW_LIST);
      await user.selectOptions(roleSelect(editor), '閲覧メンバー');
      await waitFor(() => expect(screen.queryByText(viewer.email)).toBeNull());

      readOldBody([me, editor, viewer]);
      await flush();

      expect(roleSelect(editor)).toHaveValue('viewer');
      expect(screen.queryByText(viewer.email)).toBeNull();
    });
  });
});

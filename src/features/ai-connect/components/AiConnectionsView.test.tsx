import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AI_CONNECTIONS_MESSAGES } from '@/constants/mcp';

/**
 * 仕様（TECH_01「AI 連携の管理画面（/ai-connections）」）:
 * - 同意画面で許可した AI クライアント（grant）の一覧．クライアント名・URL（リンクにしない）・
 *   許可した日時（日本時間）・許可したスコープ（同意画面と同じ説明文）を出す
 * - 0 件のとき・取得に失敗したときはその旨を表示する
 * - 「解除」は確認ダイアログを経て revokeGrant({ clientId }) を呼び，成功したら一覧を取り直す
 * - 解除するとツールはすぐに使えなくなるが，DB の API を直接呼ばれた分は最長 1 時間ほど
 *   読み取れることがある旨を断定しない書き方で示す
 * - 一覧・解除はブラウザの Supabase クライアントから直接呼ぶ
 * - 連携ごとに「書き込みを許可」のスイッチを出す（最初は OFF）．ON は確認ダイアログを経て，OFF はすぐに切り替える．
 *   状態が分からない間はスイッチを操作させず，ON・OFF のどちらとも示さない．一覧と解除は使えるままにする
 */

const mockOAuth = vi.hoisted(() => ({
  listGrants: vi.fn(),
  revokeGrant: vi.fn(),
}));
const mockRpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { oauth: mockOAuth }, rpc: mockRpc }),
}));

import { AiConnectionsView } from './AiConnectionsView';

type Grant = {
  client: { id: string; name: string; uri: string; logo_uri: string };
  scopes: string[];
  granted_at: string;
};

type GrantOverrides = Partial<Omit<Grant, 'client'>> & { client?: Partial<Grant['client']> };

function grant(overrides: GrantOverrides = {}): Grant {
  const { client, ...rest } = overrides;
  return {
    client: { id: 'client-1', name: 'Claude', uri: 'https://claude.ai', logo_uri: '', ...client },
    scopes: ['openid', 'email'],
    // 2026-12-16 05:20 UTC = 2026-12-16 14:20 JST
    granted_at: '2026-12-16T05:20:00Z',
    ...rest,
  };
}

const CLAUDE = grant();
const CHATGPT = grant({
  client: { id: 'client-2', name: 'ChatGPT', uri: 'https://chatgpt.com' },
  scopes: ['openid'],
  granted_at: '2026-12-17T15:05:00Z', // JST 2026-12-18 00:05
});

function listReturns(grants: Grant[]) {
  mockOAuth.listGrants.mockResolvedValue({ data: grants, error: null });
}

type RpcResult = { data: unknown; error: unknown };
type SetArgs = { p_client_id: string; p_allowed: boolean };

/** DB に保存されている，書き込みを許可したクライアント ID */
let allowedOnServer: Set<string>;
/** 書き込みの許可の DB 関数の動き（テストごとに失敗・待ちに差し替える） */
let listPermissions: () => Promise<RpcResult>;
let setPermission: (args: SetArgs) => Promise<RpcResult>;

/** set_mcp_write_permission に渡った引数 */
function permissionChanges(): SetArgs[] {
  return mockRpc.mock.calls.filter(([fn]) => fn === 'set_mcp_write_permission').map(([, args]) => args);
}

function writeSwitch(clientName: string): HTMLElement {
  return screen.getByRole('switch', { name: new RegExp(`${clientName}.*書き込みを許可`) });
}

/** 一覧の「解除」ボタン（確認ダイアログの中の確定ボタンを除く） */
function listRevokeButtons(): HTMLElement[] {
  return within(screen.getByRole('list')).getAllByRole('button');
}

async function openRevokeDialog(user: ReturnType<typeof userEvent.setup>, clientName: string) {
  const item = screen.getByText(clientName).closest('li')!;
  await user.click(within(item).getByRole('button', { name: '解除' }));
  return screen.getByRole('dialog');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mockOAuth.revokeGrant.mockResolvedValue({ data: {}, error: null });
  allowedOnServer = new Set();
  listPermissions = async () => ({ data: [...allowedOnServer], error: null });
  setPermission = async ({ p_client_id, p_allowed }) => {
    if (p_allowed) allowedOnServer.add(p_client_id);
    else allowedOnServer.delete(p_client_id);
    return { data: null, error: null };
  };
  mockRpc.mockImplementation((fn: string, args: SetArgs) => {
    if (fn === 'list_mcp_write_permissions') return listPermissions();
    if (fn === 'set_mcp_write_permission') return setPermission(args);
    throw new Error(`unexpected rpc: ${fn}`);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AiConnectionsView: 一覧', () => {
  test('0 件なら「許可している AI クライアントはありません。」を表示する', async () => {
    listReturns([]);
    render(<AiConnectionsView />);

    expect(await screen.findByText('許可している AI クライアントはありません。')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  test('取得に失敗した（error が返った）ら取得失敗のメッセージを表示する', async () => {
    mockOAuth.listGrants.mockResolvedValue({ data: null, error: new Error('boom') });
    render(<AiConnectionsView />);

    expect(await screen.findByText(AI_CONNECTIONS_MESSAGES.listFailed)).toBeInTheDocument();
    expect(screen.queryByText('許可している AI クライアントはありません。')).not.toBeInTheDocument();
  });

  test('取得が例外で失敗しても取得失敗のメッセージを表示する', async () => {
    mockOAuth.listGrants.mockRejectedValue(new Error('network'));
    render(<AiConnectionsView />);

    expect(await screen.findByText(AI_CONNECTIONS_MESSAGES.listFailed)).toBeInTheDocument();
  });

  test('クライアント名・URL・許可日時（日本時間）・スコープの説明を表示する', async () => {
    listReturns([CLAUDE, CHATGPT]);
    render(<AiConnectionsView />);

    const claude = (await screen.findByText('Claude')).closest('li')!;
    expect(within(claude).getByText('https://claude.ai')).toBeInTheDocument();
    expect(within(claude).getByText(/2026\/12\/16 14:20/)).toBeInTheDocument();
    // 同意画面と同じスコープの説明文
    expect(within(claude).getByText(/ログインしているユーザーの識別子/)).toBeInTheDocument();
    expect(within(claude).getByText(/メールアドレス/)).toBeInTheDocument();

    const chatgpt = screen.getByText('ChatGPT').closest('li')!;
    // 日本時間では日付が翌日になる
    expect(within(chatgpt).getByText(/2026\/12\/18 00:05/)).toBeInTheDocument();
    expect(within(chatgpt).queryByText(/メールアドレス/)).not.toBeInTheDocument();

    expect(listRevokeButtons()).toHaveLength(2);
  });

  test('クライアントの URL はリンクにしない（クライアントの申告のため）', async () => {
    listReturns([CLAUDE]);
    render(<AiConnectionsView />);

    await screen.findByText('Claude');
    const list = screen.getByRole('list');
    expect(within(list).queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryByRole('link', { name: 'https://claude.ai' })).not.toBeInTheDocument();
  });

  test('名前が空のクライアントは「（名前なし）」と表示する', async () => {
    listReturns([grant({ client: { name: '' } })]);
    render(<AiConnectionsView />);

    expect(await screen.findByText('（名前なし）')).toBeInTheDocument();
  });

  test('スコープが空なら「なし」と表示する', async () => {
    listReturns([grant({ scopes: [] })]);
    render(<AiConnectionsView />);

    const item = (await screen.findByText('Claude')).closest('li')!;
    expect(within(item).getByText(/許可した情報.*なし/)).toBeInTheDocument();
  });

  test('解除するとツールをすぐに使えなくなること，DB の API の直接の呼び出しは最長 1 時間ほど残りうることを示す', async () => {
    listReturns([]);
    render(<AiConnectionsView />);

    const note = screen.getByText(/最長 1 時間ほど/);
    expect(note).toHaveTextContent(/AI 連携のツールをすぐに使えなくなり/);
    expect(note).toHaveTextContent(/データベースの API を直接呼び出された場合は、解除後も最長 1 時間ほど読み取れることがあります/);
    // 変更前の説明（ツールも解除後しばらく使える）を残さない
    expect(note).not.toHaveTextContent(/使える場合があります/);
    await screen.findByText('許可している AI クライアントはありません。');
  });

  test('プライバシーポリシーとかるた会一覧へのリンクがある', async () => {
    listReturns([]);
    render(<AiConnectionsView />);

    expect(screen.getByRole('link', { name: 'プライバシーポリシー' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: /かるた会一覧/ })).toHaveAttribute('href', '/organizations');
    await screen.findByText('許可している AI クライアントはありません。');
  });
});

describe('AiConnectionsView: 解除', () => {
  test('解除ボタンで対象名を含む確認ダイアログを開く（まだ解除しない）', async () => {
    const user = userEvent.setup();
    listReturns([CLAUDE, CHATGPT]);
    render(<AiConnectionsView />);
    await screen.findByText('ChatGPT');

    const dialog = await openRevokeDialog(user, 'ChatGPT');

    expect(within(dialog).getByText(/「ChatGPT」/)).toBeInTheDocument();
    expect(mockOAuth.revokeGrant).not.toHaveBeenCalled();
  });

  test('キャンセルすると解除しない', async () => {
    const user = userEvent.setup();
    listReturns([CLAUDE]);
    render(<AiConnectionsView />);
    await screen.findByText('Claude');

    const dialog = await openRevokeDialog(user, 'Claude');
    await user.click(within(dialog).getByRole('button', { name: 'キャンセル' }));

    expect(mockOAuth.revokeGrant).not.toHaveBeenCalled();
    expect(mockOAuth.listGrants).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Claude')).toBeInTheDocument();
  });

  test('確定すると revokeGrant({ clientId }) を呼び，一覧を取り直す', async () => {
    const user = userEvent.setup();
    listReturns([CLAUDE, CHATGPT]);
    render(<AiConnectionsView />);
    await screen.findByText('ChatGPT');

    const dialog = await openRevokeDialog(user, 'ChatGPT');
    listReturns([CLAUDE]);
    await user.click(within(dialog).getByRole('button', { name: '解除' }));

    expect(mockOAuth.revokeGrant).toHaveBeenCalledTimes(1);
    expect(mockOAuth.revokeGrant).toHaveBeenCalledWith({ clientId: 'client-2' });
    await waitFor(() => expect(screen.queryByText('ChatGPT')).not.toBeInTheDocument());
    expect(mockOAuth.listGrants).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Claude')).toBeInTheDocument();
  });

  test('最後の 1 件を解除すると 0 件の表示になる', async () => {
    const user = userEvent.setup();
    listReturns([CLAUDE]);
    render(<AiConnectionsView />);
    await screen.findByText('Claude');

    const dialog = await openRevokeDialog(user, 'Claude');
    listReturns([]);
    await user.click(within(dialog).getByRole('button', { name: '解除' }));

    expect(await screen.findByText('許可している AI クライアントはありません。')).toBeInTheDocument();
  });

  test.each([
    ['error が返る', () => mockOAuth.revokeGrant.mockResolvedValue({ data: null, error: new Error('x') })],
    ['例外が投げられる', () => mockOAuth.revokeGrant.mockRejectedValue(new Error('network'))],
  ])('解除に失敗（%s）したら失敗のメッセージを出し，一覧は残す', async (_label, arrange) => {
    const user = userEvent.setup();
    listReturns([CLAUDE, CHATGPT]);
    arrange();
    render(<AiConnectionsView />);
    await screen.findByText('ChatGPT');

    const dialog = await openRevokeDialog(user, 'ChatGPT');
    await user.click(within(dialog).getByRole('button', { name: '解除' }));

    expect(await screen.findByText(AI_CONNECTIONS_MESSAGES.revokeFailed)).toBeInTheDocument();
    expect(screen.getByText('Claude')).toBeInTheDocument();
    expect(screen.getByText('ChatGPT')).toBeInTheDocument();
    // 失敗したら一覧は取り直さない
    expect(mockOAuth.listGrants).toHaveBeenCalledTimes(1);
    // ボタンは再び押せる
    for (const button of listRevokeButtons()) expect(button).toBeEnabled();
  });

  test('解除中は一覧の全ボタンが押せず，押したボタンは「解除中...」になる', async () => {
    const user = userEvent.setup();
    listReturns([CLAUDE, CHATGPT]);
    let resolveRevoke!: (value: unknown) => void;
    mockOAuth.revokeGrant.mockReturnValue(
      new Promise((resolve) => {
        resolveRevoke = resolve;
      }),
    );
    render(<AiConnectionsView />);
    await screen.findByText('ChatGPT');

    const dialog = await openRevokeDialog(user, 'ChatGPT');
    await user.click(within(dialog).getByRole('button', { name: '解除' }));

    const chatgpt = screen.getByText('ChatGPT').closest('li')!;
    const claude = screen.getByText('Claude').closest('li')!;
    expect(within(chatgpt).getByRole('button', { name: '解除中...' })).toBeDisabled();
    expect(within(claude).getByRole('button', { name: '解除' })).toBeDisabled();

    listReturns([CLAUDE]);
    resolveRevoke({ data: {}, error: null });
    await waitFor(() => expect(screen.queryByText('ChatGPT')).not.toBeInTheDocument());
    expect(within(screen.getByText('Claude').closest('li')!).getByRole('button', { name: '解除' })).toBeEnabled();
  });
});

describe('AiConnectionsView: 書き込みの許可', () => {
  const FAILED: RpcResult = { data: null, error: new Error('boom') };

  async function renderList() {
    const user = userEvent.setup();
    listReturns([CLAUDE, CHATGPT]);
    render(<AiConnectionsView />);
    await screen.findByText('ChatGPT');
    return user;
  }

  /** スイッチを押して開いた確認ダイアログで「許可する」を押す */
  async function turnOn(user: ReturnType<typeof userEvent.setup>, clientName: string) {
    await user.click(writeSwitch(clientName));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '許可する' }));
  }

  /** ON・OFF のどちらとも示さず，操作もさせない（実際は ON なのに OFF と見せると，書けないと誤解させる） */
  function expectStateUnknown() {
    for (const el of screen.queryAllByRole('switch')) expect(el).toBeDisabled();
    expect(screen.queryByText(/書き込みを許可: (ON|OFF)/)).not.toBeInTheDocument();
  }

  test('最初は OFF で，許可した連携だけを ON と表示する', async () => {
    allowedOnServer.add('client-2');
    await renderList();

    expect(await screen.findAllByRole('switch')).toHaveLength(2);
    expect(writeSwitch('Claude')).not.toBeChecked();
    expect(writeSwitch('ChatGPT')).toBeChecked();
  });

  test('状態を取得中は「確認中...」と出し，ON・OFF を示さない（回帰）', async () => {
    allowedOnServer.add('client-1');
    let finish!: () => void;
    listPermissions = () =>
      new Promise((resolve) => {
        finish = () => resolve({ data: [...allowedOnServer], error: null });
      });
    await renderList();

    expect(screen.getAllByText('書き込みを許可: 確認中...')).toHaveLength(2);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expectStateUnknown();

    finish();
    expect(await screen.findAllByRole('switch')).toHaveLength(2);
    expect(writeSwitch('Claude')).toBeChecked();
  });

  test.each<[string, () => Promise<RpcResult>]>([
    ['error が返る', async () => FAILED],
    ['例外が投げられる', async () => Promise.reject(new Error('network'))],
  ])('状態の取得に失敗（%s）したら「確認できません」と出し，ON・OFF を示さない（回帰）', async (_label, fail) => {
    allowedOnServer.add('client-1');
    listPermissions = fail;
    await renderList();

    expect(await screen.findAllByText('書き込みを許可: 確認できません')).toHaveLength(2);
    expect(screen.getByText(AI_CONNECTIONS_MESSAGES.writePermissionListFailed)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expectStateUnknown();
  });

  test('状態の取得に失敗しても，一覧の表示と解除はできる', async () => {
    listPermissions = async () => FAILED;
    const user = await renderList();
    await screen.findAllByText('書き込みを許可: 確認できません');

    const dialog = await openRevokeDialog(user, 'ChatGPT');
    listReturns([CLAUDE]);
    await user.click(within(dialog).getByRole('button', { name: '解除' }));

    await waitFor(() => expect(screen.queryByText('ChatGPT')).not.toBeInTheDocument());
    expect(mockOAuth.revokeGrant).toHaveBeenCalledWith({ clientId: 'client-2' });
    expect(screen.getByText('Claude')).toBeInTheDocument();
  });

  test('ON は，対象と何ができるようになるかを示す確認を経る（押しただけでは変えない）', async () => {
    const user = await renderList();
    await screen.findAllByRole('switch');

    await user.click(writeSwitch('ChatGPT'));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(
      /「ChatGPT」に、対戦結果の記録、選手の登録・編集、対戦の組み合わせの下書きの作成を許可します（対戦の確定・保存は AI にはできません）/,
    );
    expect(permissionChanges()).toEqual([]);
    expect(writeSwitch('ChatGPT')).not.toBeChecked();
  });

  test('組み合わせは下書きまでで人が確定・保存することと，下書きは変更履歴に残らず戻せないことを示す', async () => {
    await renderList();

    expect(screen.getByText(/確定・保存は人が画面で行います/)).toHaveTextContent(/組み合わせは「対戦決定」の下書きに入るところまで/);
    expect(screen.getByText(/組み合わせの下書きは変更履歴に残らず、置き換えると元に戻せません/)).toBeInTheDocument();
  });

  test('確認をキャンセルすると OFF のまま', async () => {
    const user = await renderList();
    await screen.findAllByRole('switch');

    await user.click(writeSwitch('Claude'));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'キャンセル' }));

    expect(permissionChanges()).toEqual([]);
    expect(writeSwitch('Claude')).not.toBeChecked();
  });

  test('「許可する」で，その連携だけを ON にする', async () => {
    const user = await renderList();
    await screen.findAllByRole('switch');

    await turnOn(user, 'ChatGPT');

    await waitFor(() => expect(writeSwitch('ChatGPT')).toBeChecked());
    expect(permissionChanges()).toEqual([{ p_client_id: 'client-2', p_allowed: true }]);
    expect(writeSwitch('Claude')).not.toBeChecked();
  });

  test('OFF は確認を挟まずにすぐ切り替える', async () => {
    allowedOnServer = new Set(['client-1', 'client-2']);
    const user = await renderList();
    await screen.findAllByRole('switch');

    await user.click(writeSwitch('Claude'));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(writeSwitch('Claude')).not.toBeChecked());
    expect(permissionChanges()).toEqual([{ p_client_id: 'client-1', p_allowed: false }]);
    expect(writeSwitch('ChatGPT')).toBeChecked();
  });

  test('変更中はどの連携のスイッチも押せない', async () => {
    const user = await renderList();
    await screen.findAllByRole('switch');
    let finish!: (value: RpcResult) => void;
    setPermission = () =>
      new Promise((resolve) => {
        finish = resolve;
      });

    await turnOn(user, 'Claude');
    for (const el of screen.getAllByRole('switch')) expect(el).toBeDisabled();

    finish({ data: null, error: null });
    await waitFor(() => expect(writeSwitch('Claude')).toBeEnabled());
  });

  const failures: [string, () => Promise<RpcResult>][] = [
    ['error が返る', async () => FAILED],
    ['例外が投げられる', async () => Promise.reject(new Error('network'))],
  ];

  test.each(failures)('ON への変更に失敗（%s）したらエラーを出し，OFF のまま', async (_label, fail) => {
    const user = await renderList();
    await screen.findAllByRole('switch');
    setPermission = fail;

    await turnOn(user, 'Claude');

    expect(await screen.findByText(AI_CONNECTIONS_MESSAGES.writePermissionFailed)).toBeInTheDocument();
    await waitFor(() => expect(writeSwitch('Claude')).toBeEnabled());
    expect(writeSwitch('Claude')).not.toBeChecked();
  });

  test.each(failures)('OFF への変更に失敗（%s）したらエラーを出し，ON のまま', async (_label, fail) => {
    allowedOnServer.add('client-1');
    const user = await renderList();
    await screen.findAllByRole('switch');
    setPermission = fail;

    await user.click(writeSwitch('Claude'));

    expect(await screen.findByText(AI_CONNECTIONS_MESSAGES.writePermissionFailed)).toBeInTheDocument();
    await waitFor(() => expect(writeSwitch('Claude')).toBeEnabled());
    expect(writeSwitch('Claude')).toBeChecked();
  });

  test('ON にした後の状態の取り直しに失敗したら，変更前の OFF を表示し続けない', async () => {
    const user = await renderList();
    await screen.findAllByRole('switch');
    listPermissions = async () => FAILED;

    await turnOn(user, 'Claude');

    expect(await screen.findByText(AI_CONNECTIONS_MESSAGES.writePermissionListFailed)).toBeInTheDocument();
    // 保存は成功していて，実際は書き込める
    expect(allowedOnServer.has('client-1')).toBe(true);
    expectStateUnknown();
  });

  test('解除に成功したら，その連携の許可も消す', async () => {
    allowedOnServer = new Set(['client-1', 'client-2']);
    const user = await renderList();
    await screen.findAllByRole('switch');

    const dialog = await openRevokeDialog(user, 'ChatGPT');
    listReturns([CLAUDE]);
    await user.click(within(dialog).getByRole('button', { name: '解除' }));

    await waitFor(() => expect(permissionChanges()).toEqual([{ p_client_id: 'client-2', p_allowed: false }]));
    expect([...allowedOnServer]).toEqual(['client-1']);
  });

  test('解除に失敗したら，許可は消さない', async () => {
    allowedOnServer.add('client-2');
    mockOAuth.revokeGrant.mockResolvedValue({ data: null, error: new Error('x') });
    const user = await renderList();
    await screen.findAllByRole('switch');

    const dialog = await openRevokeDialog(user, 'ChatGPT');
    await user.click(within(dialog).getByRole('button', { name: '解除' }));

    await screen.findByText(AI_CONNECTIONS_MESSAGES.revokeFailed);
    expect(permissionChanges()).toEqual([]);
    expect(writeSwitch('ChatGPT')).toBeChecked();
  });

  test('書き込める範囲・できないこと・変更履歴から戻せること・つなぎ直すと OFF に戻ることを説明する', async () => {
    await renderList();
    await screen.findAllByRole('switch');

    expect(screen.getByText(/つないだ直後の AI は読み取りだけ/)).toHaveTextContent(/削除、メンバーの管理、設定の変更はできません/);
    expect(screen.getByText(/「変更履歴」に残り/)).toHaveTextContent(/つなぎ直すと、「書き込みを許可」は OFF に戻ります/);
  });
});

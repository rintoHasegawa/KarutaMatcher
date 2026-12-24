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
 */

const mockOAuth = vi.hoisted(() => ({
  listGrants: vi.fn(),
  revokeGrant: vi.fn(),
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { oauth: mockOAuth } }),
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

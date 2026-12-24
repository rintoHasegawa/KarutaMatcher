import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ORGANIZATION_MESSAGES } from '@/constants/messages';
import { PRIVACY_CONTACT_EMAIL } from '@/constants/privacy';

const push = vi.fn();
const refresh = vi.fn();
const signOut = vi.fn<(options?: { scope?: string }) => Promise<{ error: null }>>(async () => ({ error: null }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh, replace: vi.fn() }),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut: (options?: { scope?: string }) => signOut(options) } }),
}));

import { OrganizationsHub } from './OrganizationsHub';

const JOIN_HEADING = /かるた会に入りたい人/;
const START_HEADING = /新しくかるた会を始めたい人/;

function okRes(data: unknown) {
  return { ok: true, status: 200, json: async () => data };
}

/** 所属一覧の GET の応答を決める（既定は所属 0 件） */
function setupFetch(respond: () => Promise<unknown> = async () => okRes([])) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation(respond);
  return fetchMock;
}

async function renderLoaded() {
  render(<OrganizationsHub />);
  await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());
}

function expectNoGuide() {
  expect(screen.queryByRole('heading', { name: JOIN_HEADING })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: START_HEADING })).not.toBeInTheDocument();
  expect(screen.queryByText(new RegExp(PRIVACY_CONTACT_EMAIL))).not.toBeInTheDocument();
}

/** かるた会を作る操作（入力欄・フォーム・作成ボタン）が無いこと */
function expectNoCreateControls(container: HTMLElement = document.body) {
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(container.querySelector('form')).toBeNull();
  expect(screen.queryByRole('button', { name: /作成|作る/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /作成|作る/ })).not.toBeInTheDocument();
}

/** 仕様: SPEC_01「かるた会一覧（/organizations）」/ Issue #318 */
describe('OrganizationsHub: 所属するかるた会の表示', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    push.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test('所属があれば名前・権限を並べ，「入る」でその会へ遷移する．案内と作成の操作は出さない', async () => {
    const fetchMock = setupFetch(async () =>
      okRes([
        { id: 'org-a', name: '東京かるた会', role: 'master' },
        { id: 'org-b', name: '大阪かるた会', role: 'viewer' },
      ]),
    );
    const user = userEvent.setup();
    await renderLoaded();

    const [first, second] = screen.getAllByRole('listitem');
    expect(within(first).getByText('東京かるた会')).toBeInTheDocument();
    expect(within(first).getByText('マスター')).toBeInTheDocument();
    expect(within(second).getByText('大阪かるた会')).toBeInTheDocument();
    expect(within(second).getByText('閲覧メンバー')).toBeInTheDocument();
    expectNoGuide();
    expectNoCreateControls();

    await user.click(within(second).getByRole('button', { name: '入る' }));
    expect(push).toHaveBeenCalledWith('/o/org-b/matches');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['admin', '管理者'],
    ['master', 'マスター'],
    ['editor', '編集メンバー'],
    ['viewer', '閲覧メンバー'],
    ['unknown-role', 'unknown-role'],
  ])('権限 %s は「%s」と表示する（知らない値はそのまま）', async (role, label) => {
    setupFetch(async () => okRes([{ id: 'org-a', name: '東京かるた会', role }]));
    await renderLoaded();

    expect(within(screen.getByRole('listitem')).getByText(label)).toBeInTheDocument();
  });

  test('所属 0 件なら，入りたい人と始めたい人を見出しで分けて案内する', async () => {
    setupFetch();
    await renderLoaded();

    const join = screen.getByRole('heading', { name: JOIN_HEADING }).parentElement!;
    expect(join).toHaveTextContent(/先生や代表の人/);
    expect(join).toHaveTextContent(/メールアドレス/);
    expect(join).toHaveTextContent(/招待/);

    const start = screen.getByRole('heading', { name: START_HEADING }).parentElement!;
    expect(start).toHaveTextContent(/運営/);
    expect(start).toHaveTextContent(/かるた会の名前/);
    expect(start).toHaveTextContent(/メールアドレス/);
  });

  test('運営の連絡先は「始めたい人」の側だけにあり，プライバシーポリシーの問い合わせ先への mailto リンクになる', async () => {
    setupFetch();
    await renderLoaded();

    const contact = screen.getByRole('link', { name: PRIVACY_CONTACT_EMAIL });
    expect(contact).toHaveAttribute('href', `mailto:${PRIVACY_CONTACT_EMAIL}`);
    expect(screen.getByRole('heading', { name: START_HEADING }).parentElement).toContainElement(contact);
  });

  test('所属 0 件の画面に「マスター」等の用語を使わず，作成の操作も置かない', async () => {
    setupFetch();
    await renderLoaded();

    expect(document.body).not.toHaveTextContent(/マスター|管理者|権限/);
    expectNoCreateControls();
  });

  test.each([
    [
      '500 が返った',
      async () => ({ ok: false, status: 500, json: async () => ({ error: 'db error' }) }),
    ],
    ['通信に失敗した', () => Promise.reject(new Error('network down'))],
  ])('一覧の取得で%sときは再読み込みを促すエラーを出し，所属 0 件の案内は出さない', async (_label, respond) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setupFetch(respond);
    await renderLoaded();

    expect(screen.getByText(ORGANIZATION_MESSAGES.fetchFailed)).toBeInTheDocument();
    expect(ORGANIZATION_MESSAGES.fetchFailed).toMatch(/再読み込み/);
    expectNoGuide();
    expect(screen.queryByText(/まだどのかるた会にも/)).not.toBeInTheDocument();
    expectNoCreateControls();
  });

  test('読み込み中は所属 0 件の案内を出さない', async () => {
    const fetchMock = setupFetch(() => new Promise(() => {}));
    render(<OrganizationsHub />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
    expectNoGuide();
  });
});

describe('OrganizationsHub: ヘルプへのリンク（Issue #189）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setupFetch();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('/help を指す「ヘルプ」リンクがあり，「ログアウト」の左（前）に並ぶ', async () => {
    render(<OrganizationsHub />);
    await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());

    const help = screen.getByRole('link', { name: 'ヘルプ' });
    expect(help).toHaveAttribute('href', '/help');
    const logout = screen.getByRole('button', { name: 'ログアウト' });
    expect(
      help.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

// TECH_01「AI 連携の管理画面（/ai-connections）」: かるた会一覧の右上の「AI 連携」．MCP が有効なときだけ出す
describe('OrganizationsHub: AI 連携へのリンク', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setupFetch();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('既定では「AI 連携」リンクを出さない', async () => {
    render(<OrganizationsHub />);
    await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());

    expect(screen.queryByRole('link', { name: 'AI 連携' })).not.toBeInTheDocument();
  });

  test('showAiConnections=false なら「AI 連携」リンクを出さない', async () => {
    render(<OrganizationsHub showAiConnections={false} />);
    await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());

    expect(screen.queryByRole('link', { name: 'AI 連携' })).not.toBeInTheDocument();
  });

  test('showAiConnections なら /ai-connections を指す「AI 連携」が ヘルプ と ログアウト の間に並ぶ', async () => {
    render(<OrganizationsHub showAiConnections />);
    await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());

    const help = screen.getByRole('link', { name: 'ヘルプ' });
    const ai = screen.getByRole('link', { name: 'AI 連携' });
    const logout = screen.getByRole('button', { name: 'ログアウト' });
    expect(ai).toHaveAttribute('href', '/ai-connections');
    expect(help.compareDocumentPosition(ai) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(ai.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('OrganizationsHub: ログアウト', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setupFetch();
    push.mockClear();
    refresh.mockClear();
    signOut.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('この端末だけをサインアウトして /login へ遷移する（AI 連携とほかの端末のログインは残す．Issue #297）', async () => {
    const user = userEvent.setup();
    await renderLoaded();

    await user.click(screen.getByRole('button', { name: 'ログアウト' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/login'));
    expect(signOut).toHaveBeenCalledTimes(1);
    // 既定（global）だと AI 連携のセッションまで消える
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(refresh).toHaveBeenCalled();
  });
});

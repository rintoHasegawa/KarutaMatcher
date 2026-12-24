import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { renderWithAuth } from '@/test-utils/auth';

const { navigation, signOutMock } = vi.hoisted(() => ({
  navigation: {
    pathname: '/o/test-org-id/matches',
    push: vi.fn(),
    refresh: vi.fn(),
  },
  signOutMock: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: navigation.push, refresh: navigation.refresh }),
}));

// 実際の遷移はテスト対象外のため、クリック時の onClick だけを呼ぶ素の <a> に置き換える
vi.mock('next/link', () => ({
  default: ({
    href,
    onClick,
    children,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </a>
  ),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut: signOutMock } }),
}));

import { Header } from './Header';

const PANEL_ID = 'header-mobile-menu';

function getMenuButton() {
  return screen.getByRole('button', { name: /メニューを(開く|閉じる)/ });
}

function getPanel() {
  const panel = document.getElementById(PANEL_ID);
  if (!panel) throw new Error('モバイルメニューのパネルが見つからない');
  return panel;
}

function getDesktopNav() {
  return screen.getByRole('navigation', { name: 'メインナビゲーション' });
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'メニューを開く' }));
}

/** PC 幅のアカウントメニューの開閉ボタン（メールアドレス＋▼．Issue #195） */
function getAccountButton() {
  const button = document.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  if (!button) throw new Error('アカウントメニューのボタンが見つからない');
  return button;
}

async function openAccountMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(getAccountButton());
  return within(screen.getByRole('menu'));
}

describe('Header', () => {
  beforeEach(() => {
    navigation.pathname = '/o/test-org-id/matches';
    navigation.push.mockReset();
    navigation.refresh.mockReset();
    signOutMock.mockReset();
    signOutMock.mockResolvedValue({ error: null });
  });

  describe('メニューボタンの初期状態', () => {
    test('閉じた状態で aria-expanded=false・aria-label「メニューを開く」・aria-controls がパネルを指す', () => {
      renderWithAuth(<Header />);

      const button = screen.getByRole('button', { name: 'メニューを開く' });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(button).toHaveAttribute('aria-controls', PANEL_ID);
      expect(getPanel()).not.toBeVisible();
    });

    test('aria-controls の指す要素が実在する', () => {
      renderWithAuth(<Header />);

      const controls = getMenuButton().getAttribute('aria-controls');
      expect(controls).toBeTruthy();
      expect(document.getElementById(controls!)).not.toBeNull();
    });
  });

  describe('開閉', () => {
    test('ボタンを押すとパネルが開き、aria-expanded=true・aria-label「メニューを閉じる」になる', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);

      const button = screen.getByRole('button', { name: 'メニューを閉じる' });
      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(getPanel()).toBeVisible();
    });

    test('開いた状態でボタンを再度押すと閉じる', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);
      await user.click(screen.getByRole('button', { name: 'メニューを閉じる' }));

      const button = screen.getByRole('button', { name: 'メニューを開く' });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(getPanel()).not.toBeVisible();
    });
  });

  describe('パネルの内容', () => {
    test('ナビ項目・「かるた会を切り替える」・「ログアウト」がパネル内にある', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { role: 'admin' } });

      await openMenu(user);
      const panel = within(getPanel());

      const mobileNav = panel.getByRole('navigation', { name: 'メインナビゲーション（モバイル）' });
      const labels = within(mobileNav)
        .getAllByRole('link')
        .map((a) => a.textContent);
      expect(labels).toEqual(['対戦決定', '出欠', '対戦履歴', '統計', '選手管理', '設定', '変更履歴', 'メンバー']);

      expect(panel.getByRole('link', { name: 'かるた会を切り替える' })).toHaveAttribute(
        'href',
        '/organizations',
      );
      expect(panel.getByRole('button', { name: 'ログアウト' })).toBeInTheDocument();
    });

    test('ナビ項目のリンク先はかるた会スコープのパスになる', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { role: 'admin', orgId: 'org-xyz' } });

      await openMenu(user);
      const panel = within(getPanel());

      expect(panel.getByRole('link', { name: '対戦履歴' })).toHaveAttribute(
        'href',
        '/o/org-xyz/history',
      );
      expect(panel.getByRole('link', { name: 'メンバー' })).toHaveAttribute(
        'href',
        '/o/org-xyz/members',
      );
      expect(panel.getByRole('link', { name: '変更履歴' })).toHaveAttribute(
        'href',
        '/o/org-xyz/change-history',
      );
      expect(panel.getByRole('link', { name: '出欠' })).toHaveAttribute(
        'href',
        '/o/org-xyz/attendance',
      );
    });

    test('メールアドレスはモバイルパネルに表示しない', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { email: 'someone@example.com' } });

      await openMenu(user);

      expect(within(getPanel()).queryByText('someone@example.com')).not.toBeInTheDocument();
    });

    test('メールアドレスは PC 幅のアカウントメニューのボタンに表示される（パネルの外）', () => {
      renderWithAuth(<Header />, { session: { email: 'someone@example.com' } });

      const button = getAccountButton();
      expect(button).toHaveTextContent('someone@example.com');
      expect(getPanel()).not.toContainElement(button);
    });

    test('パネルの項目は 主メニュー → ヘルプ → かるた会を切り替える → ログアウト の順（Issue #195）', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { role: 'admin' } });

      await openMenu(user);

      const labels = Array.from(getPanel().querySelectorAll('a, button')).map((el) =>
        el.textContent?.trim(),
      );
      expect(labels).toEqual([
        '対戦決定',
        '出欠',
        '対戦履歴',
        '統計',
        '選手管理',
        '設定',
        '変更履歴',
        'メンバー',
        'ヘルプ',
        'かるた会を切り替える',
        'ログアウト',
      ]);
    });
  });

  describe('aria-current', () => {
    test('現在ページのリンクに aria-current="page" が付き、他のリンクには付かない（パネル・デスクトップ両方）', async () => {
      navigation.pathname = '/o/test-org-id/history';
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { role: 'admin' } });

      await openMenu(user);

      for (const container of [getPanel(), getDesktopNav()]) {
        const scope = within(container);
        expect(scope.getByRole('link', { name: '対戦履歴' })).toHaveAttribute(
          'aria-current',
          'page',
        );
        expect(scope.getByRole('link', { name: '対戦決定' })).not.toHaveAttribute('aria-current');
        expect(scope.getByRole('link', { name: '設定' })).not.toHaveAttribute('aria-current');
      }
    });

    test('配下のページ（例: /players/new）でも親の項目に aria-current="page" が付く', async () => {
      navigation.pathname = '/o/test-org-id/players/new';
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);

      expect(within(getPanel()).getByRole('link', { name: '選手管理' })).toHaveAttribute(
        'aria-current',
        'page',
      );
    });

    test('現在ページのリンクだけが見た目でも区別され、色以外の手がかり（下線）も付く（パネル・デスクトップ両方）', async () => {
      navigation.pathname = '/o/test-org-id/history';
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { role: 'admin' } });

      await openMenu(user);

      for (const container of [getPanel(), getDesktopNav()]) {
        const nav = container.querySelector('nav') ?? container;
        const links = within(nav).getAllByRole('link');
        const current = links.filter((link) => link.getAttribute('aria-current') === 'page');
        const others = links.filter((link) => !current.includes(link));

        expect(current.map((link) => link.textContent)).toEqual(['対戦履歴']);
        expect(current[0]).toHaveClass('underline');
        // 他のリンクは全て同じ見た目で、現在ページのリンクとは異なる
        expect(others.length).toBeGreaterThan(1);
        expect(new Set(others.map((link) => link.className)).size).toBe(1);
        expect(others[0].className).not.toBe(current[0].className);
        expect(others[0]).not.toHaveClass('underline');
      }
    });
  });

  describe('閉じる条件', () => {
    test('パネル内のナビ項目をクリックすると閉じる', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);
      await user.click(within(getPanel()).getByRole('link', { name: '統計' }));

      expect(getPanel()).not.toBeVisible();
      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'false');
    });

    test('パネル内の「かるた会を切り替える」をクリックすると閉じる', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);
      await user.click(within(getPanel()).getByRole('link', { name: 'かるた会を切り替える' }));

      expect(getPanel()).not.toBeVisible();
    });

    test('ロゴをクリックすると閉じる', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);
      await user.click(screen.getByRole('link', { name: 'KarutaMatcher' }));

      expect(getPanel()).not.toBeVisible();
      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'false');
    });

    test('パネル内の「ログアウト」をクリックすると閉じ、サインアウトして /login へ遷移する', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);
      await user.click(within(getPanel()).getByRole('button', { name: 'ログアウト' }));

      expect(getPanel()).not.toBeVisible();
      await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/login'));
      expect(signOutMock).toHaveBeenCalledTimes(1);
      // 既定（global）だと AI 連携とほかの端末のログインまで切れる（Issue #297）
      expect(signOutMock).toHaveBeenCalledWith({ scope: 'local' });
      expect(navigation.refresh).toHaveBeenCalled();
    });

    test('ページ遷移（pathname の変化）で閉じる', async () => {
      const user = userEvent.setup();
      const { rerender } = renderWithAuth(<Header />);

      await openMenu(user);
      expect(getPanel()).toBeVisible();

      // ブラウザの戻る等、メニュー外の要因で pathname が変わった場合を想定する
      navigation.pathname = '/o/test-org-id/history';
      rerender(<Header />);

      expect(getPanel()).not.toBeVisible();
      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'false');
    });

    test('pathname が変わらない再レンダーでは開いたまま', async () => {
      const user = userEvent.setup();
      const { rerender } = renderWithAuth(<Header />);

      await openMenu(user);
      rerender(<Header />);

      expect(getPanel()).toBeVisible();
    });

    test('Esc で閉じ、フォーカスがメニューボタンへ戻る', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);
      // パネル内の要素にフォーカスがある状態から Esc を押す
      within(getPanel()).getByRole('link', { name: '対戦履歴' }).focus();
      await user.keyboard('{Escape}');

      expect(getPanel()).not.toBeVisible();
      const button = screen.getByRole('button', { name: 'メニューを開く' });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(button).toHaveFocus();
    });

    test('閉じている状態で Esc を押しても何も起きない（フォーカスを奪わない）', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      const logo = screen.getByRole('link', { name: 'KarutaMatcher' });
      logo.focus();
      await user.keyboard('{Escape}');

      expect(getPanel()).not.toBeVisible();
      expect(logo).toHaveFocus();
    });

    test('Esc 以外のキーでは閉じない', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);
      await user.keyboard('a');

      expect(getPanel()).toBeVisible();
    });
  });

  describe('ロールに応じたナビ項目の出し分け', () => {
    test.each([
      ['admin', ['対戦決定', '出欠', '対戦履歴', '統計', '選手管理', '設定', '変更履歴', 'メンバー']],
      ['master', ['対戦決定', '出欠', '対戦履歴', '統計', '選手管理', '設定', '変更履歴', 'メンバー']],
      ['editor', ['対戦決定', '出欠', '対戦履歴', '統計', '選手管理', '設定', '変更履歴']],
      ['viewer', ['出欠', '対戦履歴', '統計', '選手管理', '設定', '変更履歴']],
    ] as const)('%s ではパネル・デスクトップとも %j を表示する', async (role, expected) => {
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { role } });

      await openMenu(user);

      const mobileNav = within(getPanel()).getByRole('navigation', {
        name: 'メインナビゲーション（モバイル）',
      });
      for (const nav of [mobileNav, getDesktopNav()]) {
        const labels = within(nav)
          .getAllByRole('link')
          .map((a) => a.textContent);
        expect(labels).toEqual(expected);
      }
    });
  });

  describe('ヘルプへのリンク（Issue #189）', () => {
    test('PC 幅ではアカウントメニューを開くと /help を指す「ヘルプ」がある', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      const menu = await openAccountMenu(user);

      expect(menu.getByRole('menuitem', { name: 'ヘルプ' })).toHaveAttribute('href', '/help');
    });

    test('PC 幅でもアカウントメニューを開くまで「ヘルプ」は見えない（Issue #195）', () => {
      renderWithAuth(<Header />);

      // パネルもアカウントメニューも閉じていれば hidden のため，ロールでは取れない
      expect(screen.queryByRole('link', { name: 'ヘルプ' })).toBeNull();
      expect(screen.queryByRole('menuitem', { name: 'ヘルプ' })).toBeNull();
    });

    test('モバイルメニューのパネル内に /help を指す「ヘルプ」リンクがある', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);

      expect(within(getPanel()).getByRole('link', { name: 'ヘルプ' })).toHaveAttribute(
        'href',
        '/help',
      );
    });

    test('「ヘルプ」はメインナビゲーションの項目には含まれない', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { role: 'admin' } });

      await openMenu(user);

      expect(within(getDesktopNav()).queryByRole('link', { name: 'ヘルプ' })).toBeNull();
      const mobileNav = within(getPanel()).getByRole('navigation', {
        name: 'メインナビゲーション（モバイル）',
      });
      expect(within(mobileNav).queryByRole('link', { name: 'ヘルプ' })).toBeNull();
    });

    test('モバイルメニューの「ヘルプ」を押すとパネルが閉じる', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      await openMenu(user);
      await user.click(within(getPanel()).getByRole('link', { name: 'ヘルプ' }));

      expect(getPanel()).not.toBeVisible();
      expect(screen.getByRole('button', { name: 'メニューを開く' })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
    });
  });

  describe('デスクトップ表示（アカウントメニュー．Issue #195）', () => {
    test('閉じた状態では「ヘルプ」「かるた会を切り替える」「ログアウト」は見えない', () => {
      renderWithAuth(<Header />);

      expect(getAccountButton()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('menu')).toBeNull();
      expect(screen.queryByRole('link', { name: 'かるた会を切り替える' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'ログアウト' })).toBeNull();
    });

    test('アカウントメニューに「ヘルプ」「かるた会を切り替える」「ログアウト」が順に並ぶ', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      const menu = await openAccountMenu(user);

      expect(menu.getAllByRole('menuitem').map((el) => el.textContent)).toEqual([
        'ヘルプ',
        'かるた会を切り替える',
        'ログアウト',
      ]);
      expect(menu.getByRole('menuitem', { name: 'かるた会を切り替える' })).toHaveAttribute(
        'href',
        '/organizations',
      );
    });

    test('アカウントメニューを開くとメールアドレスの全文がメニュー内（role="menu" の外）に出る', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { email: 'someone@example.com' } });

      await openAccountMenu(user);

      const shown = screen
        .getAllByText('someone@example.com')
        .filter((el) => !getAccountButton().contains(el));
      expect(shown).toHaveLength(1);
      expect(shown[0]).toBeVisible();
      expect(screen.getByRole('menu')).not.toContainElement(shown[0]);
    });

    test('主メニューはアカウントメニューに入らず並んだまま', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { role: 'admin' } });

      const menu = await openAccountMenu(user);

      expect(within(getDesktopNav()).getAllByRole('link')).toHaveLength(8);
      expect(menu.queryByRole('menuitem', { name: '対戦履歴' })).toBeNull();
    });

    test('アカウントメニューの「ログアウト」でサインアウトして /login へ遷移する', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      const menu = await openAccountMenu(user);
      await user.click(menu.getByRole('menuitem', { name: 'ログアウト' }));

      await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/login'));
      expect(signOutMock).toHaveBeenCalledTimes(1);
      // 既定（global）だと AI 連携とほかの端末のログインまで切れる（Issue #297）
      expect(signOutMock).toHaveBeenCalledWith({ scope: 'local' });
      expect(navigation.refresh).toHaveBeenCalled();
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });

  describe('外枠（Issue #195: ヘッダーと本文の左右の端をそろえる）', () => {
    test('ヘッダーの内側は本文と同じ PAGE_CONTAINER_CLASS の外枠を使う', () => {
      const { container } = renderWithAuth(<Header />);

      const header = container.querySelector('header')!;
      const inner = header.firstElementChild as HTMLElement;
      for (const cls of PAGE_CONTAINER_CLASS.split(/\s+/)) {
        expect(inner).toHaveClass(cls);
      }
    });
  });
});

// TECH_01「AI 連携の管理画面（/ai-connections）」: 入口は PC のアカウントメニュー・スマホのメニューパネルの「AI 連携」．
// MCP が有効なとき（サーバー側で判定した showAiConnections）だけ出す
describe('Header: AI 連携の項目', () => {
  beforeEach(() => {
    navigation.pathname = '/o/test-org-id/matches';
    navigation.push.mockReset();
    navigation.refresh.mockReset();
    signOutMock.mockReset();
    signOutMock.mockResolvedValue({ error: null });
  });

  test('既定ではアカウントメニューにもモバイルのパネルにも「AI 連携」を出さない', async () => {
    const user = userEvent.setup();
    renderWithAuth(<Header />);

    const menu = await openAccountMenu(user);
    expect(menu.queryByRole('menuitem', { name: 'AI 連携' })).toBeNull();
    await user.keyboard('{Escape}');

    await openMenu(user);
    expect(within(getPanel()).queryByRole('link', { name: 'AI 連携' })).toBeNull();
  });

  test('showAiConnections のときアカウントメニューに /ai-connections を指す「AI 連携」が かるた会を切り替える の後に出る', async () => {
    const user = userEvent.setup();
    renderWithAuth(<Header showAiConnections />);

    const menu = await openAccountMenu(user);

    expect(menu.getAllByRole('menuitem').map((el) => el.textContent)).toEqual([
      'ヘルプ',
      'かるた会を切り替える',
      'AI 連携',
      'ログアウト',
    ]);
    expect(menu.getByRole('menuitem', { name: 'AI 連携' })).toHaveAttribute('href', '/ai-connections');
  });

  test('showAiConnections のときモバイルのパネルは ヘルプ → かるた会を切り替える → AI 連携 → ログアウト で終わる', async () => {
    const user = userEvent.setup();
    renderWithAuth(<Header showAiConnections />, { session: { role: 'admin' } });

    await openMenu(user);

    const labels = Array.from(getPanel().querySelectorAll('a, button')).map((el) =>
      el.textContent?.trim(),
    );
    expect(labels.slice(-4)).toEqual(['ヘルプ', 'かるた会を切り替える', 'AI 連携', 'ログアウト']);
    expect(within(getPanel()).getByRole('link', { name: 'AI 連携' })).toHaveAttribute(
      'href',
      '/ai-connections',
    );
  });
});

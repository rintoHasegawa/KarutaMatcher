import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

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
      expect(labels).toEqual(['対戦決定', '対戦履歴', '統計', '選手管理', '設定', '変更履歴', 'メンバー']);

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
    });

    test('メールアドレスはモバイルパネルに表示しない', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />, { session: { email: 'someone@example.com' } });

      await openMenu(user);

      expect(within(getPanel()).queryByText('someone@example.com')).not.toBeInTheDocument();
    });

    test('メールアドレスはデスクトップ表示側には表示される（従来どおり）', () => {
      renderWithAuth(<Header />, { session: { email: 'someone@example.com' } });

      const email = screen.getByText('someone@example.com');
      expect(getPanel()).not.toContainElement(email);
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
      ['admin', ['対戦決定', '対戦履歴', '統計', '選手管理', '設定', '変更履歴', 'メンバー']],
      ['master', ['対戦決定', '対戦履歴', '統計', '選手管理', '設定', '変更履歴', 'メンバー']],
      ['editor', ['対戦決定', '対戦履歴', '統計', '選手管理', '設定', '変更履歴']],
      ['viewer', ['対戦履歴', '統計', '選手管理', '設定', '変更履歴']],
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
    test('デスクトップ表示に /help を指す「ヘルプ」リンクがある', () => {
      renderWithAuth(<Header />);

      // パネルが閉じていれば hidden のため，ロールで取れるのはデスクトップ側のみ
      const links = screen.getAllByRole('link', { name: 'ヘルプ' });
      expect(links).toHaveLength(1);
      expect(links[0]).toHaveAttribute('href', '/help');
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

  describe('デスクトップ表示', () => {
    test('デスクトップ側の「ログアウト」でもサインアウトして /login へ遷移する', async () => {
      const user = userEvent.setup();
      renderWithAuth(<Header />);

      // パネルが閉じていれば hidden のため、ロールで取れるのはデスクトップ側のみ
      await user.click(screen.getByRole('button', { name: 'ログアウト' }));

      await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/login'));
      expect(signOutMock).toHaveBeenCalledTimes(1);
    });
  });
});

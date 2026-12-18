import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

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

import { AccountMenu } from './AccountMenu';

/**
 * 仕様（Issue #195「ヘッダーの右側をメニューにまとめる」）:
 * メールアドレス＋▼ のボタンで開くアカウントメニューに「ヘルプ」「かるた会を切り替える」「ログアウト」をまとめる．
 * 外側を押す・Esc で閉じる．キーボードでも操作できる（WAI-ARIA Menu Button パターン）
 */
const EMAIL = 'someone.with.a.very.long.address@example.com';
const ITEM_LABELS = ['ヘルプ', 'かるた会を切り替える', 'ログアウト'];

const onLogout = vi.fn();

function setup() {
  const user = userEvent.setup();
  render(
    <div>
      <AccountMenu email={EMAIL} onLogout={onLogout} />
      <button type="button">外側のボタン</button>
    </div>,
  );
  return user;
}

function getMenuButton() {
  const button = document.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  if (!button) throw new Error('アカウントメニューのボタンが見つからない');
  return button;
}

function queryMenu() {
  return screen.queryByRole('menu');
}

function getItems() {
  return within(screen.getByRole('menu')).getAllByRole('menuitem');
}

async function openByClick(user: ReturnType<typeof userEvent.setup>) {
  await user.click(getMenuButton());
}

beforeEach(() => {
  onLogout.mockReset();
});

describe('AccountMenu', () => {
  describe('閉じた状態', () => {
    test('ボタンに aria-haspopup="menu"・aria-expanded="false" が付く', () => {
      setup();

      const button = getMenuButton();
      expect(button).toHaveAttribute('aria-haspopup', 'menu');
      expect(button).toHaveAttribute('aria-expanded', 'false');
    });

    test('ボタンにメールアドレスと ▼ が表示される', () => {
      setup();

      expect(getMenuButton()).toHaveTextContent(EMAIL);
      expect(getMenuButton()).toHaveTextContent('▼');
    });

    test('メニューの項目は見えない（アクセシビリティツリーにも出ない）', () => {
      setup();

      expect(queryMenu()).toBeNull();
      expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
      for (const label of ITEM_LABELS) {
        expect(screen.queryByRole('link', { name: label })).toBeNull();
      }
      expect(screen.queryByRole('button', { name: 'ログアウト' })).toBeNull();
    });

    test('aria-controls は role="menu" の要素を指す', () => {
      setup();

      const id = getMenuButton().getAttribute('aria-controls');
      expect(id).toBeTruthy();
      const menu = document.getElementById(id!);
      expect(menu).not.toBeNull();
      expect(menu).toHaveAttribute('role', 'menu');
    });
  });

  describe('開く', () => {
    test('クリックで開き、aria-expanded="true" になる', async () => {
      const user = setup();

      await openByClick(user);

      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('menu')).toBeVisible();
    });

    test('項目は「ヘルプ」「かるた会を切り替える」「ログアウト」の順で role="menuitem"', async () => {
      const user = setup();

      await openByClick(user);

      expect(getItems().map((item) => item.textContent)).toEqual(ITEM_LABELS);
    });

    test('「ヘルプ」は /help、「かるた会を切り替える」は /organizations を指す', async () => {
      const user = setup();

      await openByClick(user);

      const menu = within(screen.getByRole('menu'));
      expect(menu.getByRole('menuitem', { name: 'ヘルプ' })).toHaveAttribute('href', '/help');
      expect(menu.getByRole('menuitem', { name: 'かるた会を切り替える' })).toHaveAttribute(
        'href',
        '/organizations',
      );
    });

    test('開くと最初の項目にフォーカスが移る', async () => {
      const user = setup();

      await openByClick(user);

      expect(getItems()[0]).toHaveFocus();
    });

    test('メールアドレスの全文がメニュー内に表示され、role="menu" の外にある', async () => {
      const user = setup();

      await openByClick(user);

      const menu = screen.getByRole('menu');
      const emails = screen.getAllByText(EMAIL);
      const shownInPopup = emails.filter((el) => !getMenuButton().contains(el));
      expect(shownInPopup).toHaveLength(1);
      expect(shownInPopup[0]).toBeVisible();
      expect(menu).not.toContainElement(shownInPopup[0]);
      expect(within(menu).queryByText(EMAIL)).toBeNull();
    });

    test('ボタンにフォーカスして Enter で開き、最初の項目にフォーカスが移る', async () => {
      const user = setup();

      getMenuButton().focus();
      await user.keyboard('{Enter}');

      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'true');
      expect(getItems()[0]).toHaveFocus();
    });

    test('ボタンにフォーカスして ↓ で開き、最初の項目にフォーカスが移る', async () => {
      const user = setup();

      getMenuButton().focus();
      await user.keyboard('{ArrowDown}');

      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'true');
      expect(getItems()[0]).toHaveFocus();
    });

    test('ボタンにフォーカスして ↑ で開き、最後の項目にフォーカスが移る（Menu Button パターン）', async () => {
      const user = setup();

      getMenuButton().focus();
      await user.keyboard('{ArrowUp}');

      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'true');
      const items = getItems();
      expect(items[items.length - 1]).toHaveFocus();
    });
  });

  describe('メニュー内のキー操作', () => {
    test('↓ で次の項目へ移り、最後の次は最初へ循環する', async () => {
      const user = setup();
      await openByClick(user);
      const items = getItems();

      await user.keyboard('{ArrowDown}');
      expect(items[1]).toHaveFocus();
      await user.keyboard('{ArrowDown}');
      expect(items[2]).toHaveFocus();
      await user.keyboard('{ArrowDown}');
      expect(items[0]).toHaveFocus();
    });

    test('↑ で前の項目へ移り、最初の前は最後へ循環する', async () => {
      const user = setup();
      await openByClick(user);
      const items = getItems();

      await user.keyboard('{ArrowUp}');
      expect(items[2]).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(items[1]).toHaveFocus();
      await user.keyboard('{ArrowUp}');
      expect(items[0]).toHaveFocus();
    });

    test('End で最後、Home で最初の項目へ移る', async () => {
      const user = setup();
      await openByClick(user);
      const items = getItems();

      await user.keyboard('{End}');
      expect(items[items.length - 1]).toHaveFocus();
      await user.keyboard('{Home}');
      expect(items[0]).toHaveFocus();
    });

    test('Esc で閉じ、フォーカスがボタンへ戻る', async () => {
      const user = setup();
      await openByClick(user);
      await user.keyboard('{ArrowDown}');

      await user.keyboard('{Escape}');

      expect(queryMenu()).toBeNull();
      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'false');
      expect(getMenuButton()).toHaveFocus();
    });

    test('Tab で閉じる', async () => {
      const user = setup();
      await openByClick(user);

      await user.tab();

      expect(queryMenu()).toBeNull();
      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'false');
    });

    test('他のキーでは閉じない', async () => {
      const user = setup();
      await openByClick(user);

      await user.keyboard('a');

      expect(screen.getByRole('menu')).toBeVisible();
    });
  });

  describe('マウス操作で閉じる', () => {
    test('外側をクリックすると閉じる', async () => {
      const user = setup();
      await openByClick(user);

      await user.click(screen.getByRole('button', { name: '外側のボタン' }));

      expect(queryMenu()).toBeNull();
      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'false');
    });

    test('外側の何も無いところ（body）をクリックしても閉じる', async () => {
      const user = setup();
      await openByClick(user);

      await user.click(document.body);

      expect(queryMenu()).toBeNull();
    });

    test('ボタンを再度クリックすると閉じる', async () => {
      const user = setup();
      await openByClick(user);

      await user.click(getMenuButton());

      expect(queryMenu()).toBeNull();
      expect(getMenuButton()).toHaveAttribute('aria-expanded', 'false');
    });

    test('メニュー内のメールアドレスをクリックしても閉じない（外側ではない）', async () => {
      const user = setup();
      await openByClick(user);

      const email = screen.getAllByText(EMAIL).find((el) => !getMenuButton().contains(el))!;
      await user.click(email);

      expect(screen.getByRole('menu')).toBeVisible();
    });

    test('閉じた後にもう一度開ける', async () => {
      const user = setup();
      await openByClick(user);
      await user.keyboard('{Escape}');

      await openByClick(user);

      expect(screen.getByRole('menu')).toBeVisible();
      expect(getItems()[0]).toHaveFocus();
    });
  });

  describe('項目の選択', () => {
    test('「ログアウト」を押すと onLogout が呼ばれ、メニューが閉じる', async () => {
      const user = setup();
      await openByClick(user);

      await user.click(
        within(screen.getByRole('menu')).getByRole('menuitem', { name: 'ログアウト' }),
      );

      expect(onLogout).toHaveBeenCalledTimes(1);
      expect(queryMenu()).toBeNull();
    });

    test('キーボードで「ログアウト」を選んで Enter でも onLogout が呼ばれる', async () => {
      const user = setup();
      await openByClick(user);

      await user.keyboard('{End}{Enter}');

      expect(onLogout).toHaveBeenCalledTimes(1);
    });

    test.each(['ヘルプ', 'かるた会を切り替える'])(
      '「%s」を押すとメニューが閉じる',
      async (label) => {
        const user = setup();
        await openByClick(user);

        await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: label }));

        expect(queryMenu()).toBeNull();
        expect(onLogout).not.toHaveBeenCalled();
      },
    );
  });
});

// TECH_01「AI 連携の管理画面（/ai-connections）」: 入口はアカウントメニューの「AI 連携」．
// MCP が有効なとき（showAiConnections）だけ出す
describe('AccountMenu: AI 連携の項目', () => {
  function setupWith(showAiConnections?: boolean) {
    const user = userEvent.setup();
    render(<AccountMenu email={EMAIL} onLogout={onLogout} showAiConnections={showAiConnections} />);
    return user;
  }

  test('既定（showAiConnections 未指定）では「AI 連携」を出さない', async () => {
    const user = setupWith(undefined);

    await user.click(getMenuButton());

    expect(getItems().map((item) => item.textContent)).toEqual(ITEM_LABELS);
    expect(screen.queryByRole('menuitem', { name: 'AI 連携' })).toBeNull();
  });

  test('showAiConnections=false なら「AI 連携」を出さない', async () => {
    const user = setupWith(false);

    await user.click(getMenuButton());

    expect(screen.queryByRole('menuitem', { name: 'AI 連携' })).toBeNull();
  });

  test('showAiConnections=true なら ヘルプ → かるた会を切り替える → AI 連携 → ログアウト の順に並び，/ai-connections を指す', async () => {
    const user = setupWith(true);

    await user.click(getMenuButton());

    expect(getItems().map((item) => item.textContent)).toEqual([
      'ヘルプ',
      'かるた会を切り替える',
      'AI 連携',
      'ログアウト',
    ]);
    expect(screen.getByRole('menuitem', { name: 'AI 連携' })).toHaveAttribute('href', '/ai-connections');
  });

  test('showAiConnections=true でも矢印キーで「AI 連携」を経由してログアウトまで循環する', async () => {
    const user = setupWith(true);

    await user.click(getMenuButton());
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: 'ログアウト' })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: 'AI 連携' })).toHaveFocus();
  });
});

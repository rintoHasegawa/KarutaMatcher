'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';

import { HELP_PATH } from '@/constants/help';
import { AI_CONNECTIONS_PATH } from '@/constants/mcp';
import { ORGANIZATIONS_PATH } from '@/constants/org';

import { HEADER_FOCUS_CLASS } from './header-styles';

/**
 * アカウントメニュー・モバイルのメニューパネルに並べるリンク項目（並び順を両方でそろえる）。
 * ログアウトはボタンのため、両方ともこの後ろに置く
 */
export const ACCOUNT_LINK_ITEMS: { href: string; label: string }[] = [
  { href: HELP_PATH, label: 'ヘルプ' },
  { href: ORGANIZATIONS_PATH, label: 'かるた会を切り替える' },
];

/** AI 連携の管理画面へのリンク項目（MCP が有効なときだけ出す） */
const AI_CONNECTIONS_LINK_ITEM = { href: AI_CONNECTIONS_PATH, label: 'AI 連携' };

/**
 * アカウントメニュー・モバイルのメニューパネルに並べるリンク項目。
 * MCP が無効のときは AI 連携の画面が 404 になるため，項目も出さない
 * @param showAiConnections - AI 連携の項目を出すか（サーバー側で `isMcpEnabled()` を判定して渡す）
 */
export function accountLinkItems(showAiConnections: boolean): { href: string; label: string }[] {
  return showAiConnections ? [...ACCOUNT_LINK_ITEMS, AI_CONNECTIONS_LINK_ITEM] : ACCOUNT_LINK_ITEMS;
}

const MENU_ITEM_CLASS =
  'block w-full whitespace-nowrap px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 focus:bg-gray-100 focus:outline-none';

/**
 * ヘッダー右側のアカウントメニュー（lg 以上で表示）。
 * メールアドレスのボタンで開閉し、ヘルプ・かるた会の切り替え・AI 連携（MCP が有効なときだけ）・ログアウトをまとめる。
 * WAI-ARIA の Menu Button パターンに沿い、矢印キー・Home/End で項目を移動し、
 * Esc・Tab・外側のクリックで閉じる
 */
export function AccountMenu({
  email,
  onLogout,
  showAiConnections = false,
}: {
  email: string;
  onLogout: () => void;
  /** AI 連携の項目を出すか（MCP が有効なときだけ true） */
  showAiConnections?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // 開いた直後にフォーカスする項目（↑キーで開いたときは最後の項目）
  const initialFocusRef = useRef<'first' | 'last'>('first');
  const menuId = useId();
  const buttonId = useId();

  function getItems(): HTMLElement[] {
    return Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  }

  function focusItem(index: number) {
    const items = getItems();
    if (items.length === 0) return;
    items[(index + items.length) % items.length].focus();
  }

  function open(initialFocus: 'first' | 'last') {
    initialFocusRef.current = initialFocus;
    setIsOpen(true);
  }

  function close(returnFocus: boolean) {
    setIsOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }

  // 開いたら項目へフォーカスを移し、キーボードだけで選べるようにする
  useEffect(() => {
    if (!isOpen) return;
    const items = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    if (!items || items.length === 0) return;
    items[initialFocusRef.current === 'first' ? 0 : items.length - 1].focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function handlePointerDown(e: PointerEvent) {
      if (!containerRef.current?.contains(e.target as Node)) setIsOpen(false);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen]);

  function handleButtonKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const initialFocus = e.key === 'ArrowDown' ? 'first' : 'last';
    if (isOpen) {
      // 既に開いているときは effect が走らないため、ここで移動する
      focusItem(initialFocus === 'first' ? 0 : -1);
    } else {
      open(initialFocus);
    }
  }

  function handleMenuKeyDown(e: React.KeyboardEvent) {
    const items = getItems();
    const current = items.indexOf(document.activeElement as HTMLElement);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusItem(current + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusItem(current - 1);
        break;
      case 'Home':
        e.preventDefault();
        focusItem(0);
        break;
      case 'End':
        e.preventDefault();
        focusItem(-1);
        break;
      case 'Escape':
        e.preventDefault();
        close(true);
        break;
      case 'Tab':
        // フォーカスは既定どおり次の要素へ進め、メニューだけ閉じる
        close(false);
        break;
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        onClick={() => (isOpen ? close(false) : open('first'))}
        onKeyDown={handleButtonKeyDown}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={menuId}
        aria-label={`アカウントメニュー（${email}）`}
        title={email}
        className={`flex items-center gap-1 rounded px-2 py-1 text-xs text-header-foreground hover:bg-white/10 hover:text-white ${HEADER_FOCUS_CLASS}`}
      >
        {/* 長いアドレスでヘッダーが折り返さないよう幅を制限する（全文は title とメニュー内で確認できる） */}
        <span className="max-w-40 truncate">{email}</span>
        <span aria-hidden="true" className="text-[0.6rem]">
          ▼
        </span>
      </button>
      <div
        hidden={!isOpen}
        className="absolute right-0 z-20 mt-1 min-w-56 rounded-md border bg-white py-1 shadow-lg"
      >
        <p className="break-all border-b px-4 py-2 text-xs text-gray-500">{email}</p>
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-labelledby={buttonId}
          onKeyDown={handleMenuKeyDown}
        >
          {accountLinkItems(showAiConnections).map((item) => (
            <Link
              key={item.href}
              href={item.href}
              role="menuitem"
              tabIndex={-1}
              onClick={() => close(false)}
              className={MENU_ITEM_CLASS}
            >
              {item.label}
            </Link>
          ))}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              close(false);
              onLogout();
            }}
            className={`${MENU_ITEM_CLASS} border-t`}
          >
            ログアウト
          </button>
        </div>
      </div>
    </div>
  );
}

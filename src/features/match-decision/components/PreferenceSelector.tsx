'use client';

import { useState, useEffect, useRef, useCallback } from 'react';

import { MATCH_PREFERENCE_LABELS } from '@/constants/match';
import type { MatchPreference } from '../utils/types';

const PREFERENCE_LABEL: Record<MatchPreference, string> = {
  coached: '被',
  stronger: '強',
  even: '同',
  weaker: '弱',
  coach: '指',
  rest: '休',
};

const PREFERENCE_BADGE: Record<MatchPreference, { label: string; color: string }> = {
  coached: { label: PREFERENCE_LABEL.coached, color: 'bg-purple-100 text-purple-700' },
  stronger: { label: PREFERENCE_LABEL.stronger, color: 'bg-red-100 text-red-700' },
  even: { label: PREFERENCE_LABEL.even, color: 'bg-gray-200 text-gray-700' },
  weaker: { label: PREFERENCE_LABEL.weaker, color: 'bg-blue-100 text-blue-700' },
  coach: { label: PREFERENCE_LABEL.coach, color: 'bg-green-100 text-green-700' },
  rest: { label: PREFERENCE_LABEL.rest, color: 'bg-amber-100 text-amber-700' },
};

/** ミニバッジ用の色（DraggablePlayerCard の右上に表示） */
export const PREFERENCE_MINI_BADGE: Record<MatchPreference, { label: string; color: string }> = {
  coached: { label: PREFERENCE_LABEL.coached, color: 'bg-purple-500 text-white' },
  stronger: { label: PREFERENCE_LABEL.stronger, color: 'bg-red-500 text-white' },
  even: { label: PREFERENCE_LABEL.even, color: 'bg-gray-500 text-white' },
  weaker: { label: PREFERENCE_LABEL.weaker, color: 'bg-blue-500 text-white' },
  coach: { label: PREFERENCE_LABEL.coach, color: 'bg-green-500 text-white' },
  rest: { label: PREFERENCE_LABEL.rest, color: 'bg-amber-500 text-white' },
};

type PreferenceBadgeProps = {
  preference: MatchPreference;
};

/** 対戦希望を小さなバッジで表示 */
export function PreferenceBadge({ preference }: PreferenceBadgeProps) {
  const { label, color } = PREFERENCE_BADGE[preference];
  return (
    <span className={`inline-block shrink-0 rounded px-1.5 py-0.5 text-xs font-bold leading-none ${color}`}>
      {label}
    </span>
  );
}

type PreferenceMenuProps = {
  playerId: string;
  currentPreference: MatchPreference | undefined;
  onSetPreference: (playerId: string, preference: MatchPreference | null) => void;
  children: React.ReactNode;
};

const LONG_PRESS_MS = 500;

/** 右クリック・長押しでコンテキストメニューを表示するラッパー */
export function PreferenceMenu({
  playerId,
  currentPreference,
  onSetPreference,
  children,
}: PreferenceMenuProps) {
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const openMenu = useCallback((x: number, y: number) => {
    setMenuPos({ x, y });
  }, []);

  const closeMenu = useCallback(() => {
    setMenuPos(null);
  }, []);

  // 右クリック
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY);
  }, [openMenu]);

  // 長押し開始
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    const touch = e.touches[0];
    longPressTimer.current = setTimeout(() => {
      openMenu(touch.clientX, touch.clientY);
    }, LONG_PRESS_MS);
  }, [openMenu]);

  // 長押しキャンセル
  const handleTouchEnd = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  const handleTouchMove = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  // メニュー外クリックで閉じる
  useEffect(() => {
    if (!menuPos) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeMenu();
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [menuPos, closeMenu]);

  const handleSelect = (pref: MatchPreference | null) => {
    onSetPreference(playerId, pref);
    closeMenu();
  };

  return (
    <div
      onContextMenu={handleContextMenu}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchMove={handleTouchMove}
    >
      {children}
      {menuPos && (
        <div
          ref={menuRef}
          className="fixed z-50 min-w-[140px] rounded-md border border-gray-200 bg-white py-1 shadow-lg"
          style={{ left: menuPos.x, top: menuPos.y }}
        >
          <button
            type="button"
            onClick={() => handleSelect(null)}
            className={`block w-full px-3 py-1.5 text-left text-sm hover:bg-gray-100 ${
              currentPreference === undefined ? 'font-bold text-gray-900' : 'text-gray-600'
            }`}
          >
            希望なし
          </button>
          {(Object.entries(MATCH_PREFERENCE_LABELS) as [MatchPreference, string][]).map(
            ([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => handleSelect(value)}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-gray-100 ${
                  currentPreference === value ? 'font-bold text-gray-900' : 'text-gray-600'
                }`}
              >
                <PreferenceBadge preference={value} />
                {label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

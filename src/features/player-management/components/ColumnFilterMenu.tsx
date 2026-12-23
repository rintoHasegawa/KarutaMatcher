'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { FilterIcon } from '@/components/icons/FilterIcon';

import type { PlayerFilterOption } from '../utils/player-table-view';

/** 一覧と画面の端との間隔（px） */
const VIEWPORT_MARGIN = 8;
/** 一覧とボタンとの間隔（px） */
const BUTTON_GAP = 4;

/** 一覧をボタンの下（下に収まらず上の方が広ければ上）に，画面からはみ出さないよう置く */
function placePanel(button: HTMLElement, panel: HTMLElement) {
  const rect = button.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = window.innerHeight;

  const spaceBelow = viewportHeight - rect.bottom - BUTTON_GAP - VIEWPORT_MARGIN;
  const spaceAbove = rect.top - BUTTON_GAP - VIEWPORT_MARGIN;
  const showAbove = panel.scrollHeight > spaceBelow && spaceAbove > spaceBelow;

  const maxLeft = viewportWidth - panel.offsetWidth - VIEWPORT_MARGIN;
  panel.style.left = `${Math.max(VIEWPORT_MARGIN, Math.min(rect.left, maxLeft))}px`;
  panel.style.top = showAbove ? 'auto' : `${rect.bottom + BUTTON_GAP}px`;
  panel.style.bottom = showAbove ? `${viewportHeight - rect.top + BUTTON_GAP}px` : 'auto';
  panel.style.maxHeight = `${Math.max(0, showAbove ? spaceAbove : spaceBelow)}px`;
}

type ColumnFilterMenuProps = {
  /** 列の見出し（読み上げの名前に使う） */
  columnLabel: string;
  options: PlayerFilterOption[];
  selected: PlayerFilterOption[];
  onToggle: (option: PlayerFilterOption) => void;
  onClear: () => void;
};

/** 表の見出しに置く絞り込みボタンと，押すと開くチェックボックスの一覧（外側のクリック・Esc で閉じる） */
export function ColumnFilterMenu({ columnLabel, options, selected, onToggle, onClear }: ColumnFilterMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const selectedValues = new Set(selected.map((option) => option.value));
  const isFiltering = selected.length > 0;

  // 表は横スクロールの枠の中にあり，absolute だと一覧が枠で切れるため，fixed にして位置を計算する．
  // 選択肢の増減や見出しの移動にも合わせるため，描画のたびに置き直す
  useLayoutEffect(() => {
    if (isOpen && buttonRef.current && panelRef.current) placePanel(buttonRef.current, panelRef.current);
  });

  useEffect(() => {
    if (!isOpen) return;

    function reposition() {
      if (buttonRef.current && panelRef.current) placePanel(buttonRef.current, panelRef.current);
    }
    function handlePointerDown(e: PointerEvent) {
      if (!containerRef.current?.contains(e.target as Node)) setIsOpen(false);
    }
    // Safari はボタンを押してもフォーカスが移らないため，要素ではなく document で受ける
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setIsOpen(false);
      buttonRef.current?.focus();
    }

    // 表の横スクロールは window まで伝わらないため，capture で受ける
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  // Tab で一覧の外へ出たら閉じる（開いたままだと表に重なって残るため）
  function handleBlur(e: React.FocusEvent) {
    if (e.relatedTarget && !containerRef.current?.contains(e.relatedTarget)) setIsOpen(false);
  }

  return (
    <div ref={containerRef} onBlur={handleBlur}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        aria-label={`${columnLabel}で絞り込む${isFiltering ? `（${selected.length}件選択中）` : ''}`}
        className={`flex items-center gap-0.5 rounded p-1.5 text-xs ${
          isFiltering ? 'bg-blue-600 text-white hover:bg-blue-700' : 'text-gray-400 hover:bg-gray-200 hover:text-gray-700'
        }`}
      >
        <FilterIcon className="h-3.5 w-3.5" />
        {isFiltering && <span>{selected.length}</span>}
      </button>
      {isOpen && (
        <div
          ref={panelRef}
          id={panelId}
          role="group"
          aria-label={`${columnLabel}の絞り込み`}
          className="fixed z-20 w-48 overflow-y-auto rounded-md border border-gray-200 bg-white py-1 font-normal shadow-lg"
        >
          {options.map((option) => (
            <label
              key={option.value}
              className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-gray-700 hover:bg-gray-100"
            >
              <input type="checkbox" checked={selectedValues.has(option.value)} onChange={() => onToggle(option)} />
              {option.label}
            </label>
          ))}
          <button
            type="button"
            onClick={onClear}
            disabled={!isFiltering}
            className="mt-1 block w-full border-t px-3 py-2 text-left text-sm text-blue-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-300"
          >
            解除
          </button>
        </div>
      )}
    </div>
  );
}

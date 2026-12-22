'use client';

import { setPairDragData } from '@/utils/pair-drag';

type PairDragHandleProps = {
  /** ペアを表すキー（落とした先の PairDropZone の onDropPair に渡る） */
  pairKey: string;
  onDragStart: () => void;
  /** ドラッグが終わったとき（落とした先が無かったときも呼ばれる） */
  onDragEnd: () => void;
  /** 掴めないようにする（取っ手を消すと表の列がずれる画面で，場所を残したまま薄く出す） */
  disabled?: boolean;
};

/**
 * ペアを団体戦へ出し入れするために掴む取っ手．
 * 選手のドラッグと区別するため，ペア全体はこの取っ手でだけ掴む．ペアを囲む要素に data-pair-card を付けて使う
 */
export function PairDragHandle({ pairKey, onDragStart, onDragEnd, disabled = false }: PairDragHandleProps) {
  return (
    <span
      draggable={!disabled}
      onDragStart={(e) => {
        if (disabled) {
          e.preventDefault();
          return;
        }
        setPairDragData(e.dataTransfer, pairKey);
        // 取っ手だけでなくペア全体を掴んでいるように見せる
        const card = e.currentTarget.closest('[data-pair-card]');
        if (card instanceof HTMLElement) e.dataTransfer.setDragImage(card, 0, 0);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={(e) => e.stopPropagation()}
      title="ドラッグしてペアを団体戦に入れる・外す"
      aria-label="ペアを移動する取っ手"
      aria-disabled={disabled || undefined}
      className={`shrink-0 rounded p-0.5 ${
        disabled
          ? 'cursor-not-allowed text-gray-200'
          : 'cursor-grab text-gray-400 hover:bg-gray-100 hover:text-gray-600 active:cursor-grabbing'
      }`}
    >
      <GripIcon />
    </span>
  );
}

/** ペアを掴む取っ手のアイコン（縦 2 列の点） */
function GripIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <circle cx="7" cy="5" r="1.5" />
      <circle cx="13" cy="5" r="1.5" />
      <circle cx="7" cy="10" r="1.5" />
      <circle cx="13" cy="10" r="1.5" />
      <circle cx="7" cy="15" r="1.5" />
      <circle cx="13" cy="15" r="1.5" />
    </svg>
  );
}

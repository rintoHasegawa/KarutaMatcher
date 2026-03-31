'use client';

import { useRef, useState } from 'react';

/** fromIndex → toIndex に移動した結果を返す */
function reorderArray<T>(arr: T[], fromIndex: number, toIndex: number): T[] {
  const result = [...arr];
  const [moved] = result.splice(fromIndex, 1);
  result.splice(toIndex, 0, moved);
  return result;
}

/** 各アイテムの translateY を計算する */
function calcOffsets(
  count: number,
  fromIndex: number,
  toIndex: number,
  itemHeight: number,
): number[] {
  const offsets = new Array(count).fill(0) as number[];
  if (fromIndex === toIndex) return offsets;

  offsets[fromIndex] = (toIndex - fromIndex) * itemHeight;

  const direction = toIndex > fromIndex ? -1 : 1;
  const start = Math.min(fromIndex, toIndex);
  const end = Math.max(fromIndex, toIndex);
  for (let i = start; i <= end; i++) {
    if (i === fromIndex) continue;
    offsets[i] = direction * itemHeight;
  }

  return offsets;
}

type UseDragReorderOptions<T> = {
  items: T[];
  onReorder: (reordered: T[]) => void;
};

/**
 * ドラッグ&ドロップ並べ替えの共通フック。
 * DOM順は固定のまま、CSS transform でスライドアニメーションを表現する。
 */
export function useDragReorder<T>({ items, onReorder }: UseDragReorderOptions<T>) {
  const [dragFromIndex, setDragFromIndex] = useState<number | null>(null);
  const [dragToIndex, setDragToIndex] = useState<number | null>(null);
  const [itemHeight, setItemHeight] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleDragStart = (e: React.DragEvent, index: number) => {
    const el = e.currentTarget as HTMLElement;
    setItemHeight(el.getBoundingClientRect().height);

    // ブラウザのゴースト画像を非表示にする
    const emptyImg = document.createElement('img');
    emptyImg.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    e.dataTransfer.setDragImage(emptyImg, 0, 0);

    setDragFromIndex(index);
    setDragToIndex(index);
  };

  const handleContainerDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (dragFromIndex === null) return;
    const container = containerRef.current;
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    const mouseY = e.clientY - containerRect.top;
    const h = itemHeight;
    if (h <= 0) return;

    const rawIndex = Math.floor(mouseY / h);
    const targetIndex = Math.max(0, Math.min(rawIndex, items.length - 1));

    if (targetIndex !== dragToIndex) {
      setDragToIndex(targetIndex);
    }
  };

  const handleDrop = () => {
    if (dragFromIndex !== null && dragToIndex !== null && dragFromIndex !== dragToIndex) {
      onReorder(reorderArray(items, dragFromIndex, dragToIndex));
    }
    setDragFromIndex(null);
    setDragToIndex(null);
  };

  const handleDragEnd = () => {
    setDragFromIndex(null);
    setDragToIndex(null);
  };

  const offsets = dragFromIndex !== null && dragToIndex !== null
    ? calcOffsets(items.length, dragFromIndex, dragToIndex, itemHeight)
    : null;

  return {
    containerRef,
    dragFromIndex,
    offsets,
    handleDragStart,
    handleContainerDragOver,
    handleDrop,
    handleDragEnd,
  };
}

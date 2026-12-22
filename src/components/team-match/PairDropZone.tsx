'use client';

import { useState, type ReactNode } from 'react';

import { getPairDragKey, isPairDrag } from '@/utils/pair-drag';

export type PairDropZoneProps = {
  /** ペアをドラッグ中で，ここに落とせるときに true（ドラッグ中の強調表示もこれで決める） */
  enabled: boolean;
  /** 落とされたペアのキー（ドラッグし始めた PairDragHandle の pairKey） */
  onDropPair: (pairKey: string) => void;
  /** 常に付けるクラス */
  className?: string;
  /** 落とせないとき（ドラッグしていないときを含む）に付けるクラス */
  idleClassName?: string;
  /** ドラッグ中で落とせるときに付けるクラス */
  activeClassName?: string;
  /** 落とせる場所の上にいるときに付けるクラス */
  overClassName?: string;
  children: ReactNode;
};

/**
 * ペアのカードを落とせる場所（団体戦の枠・個人戦の一覧）．
 * 選手のドラッグ（text/plain）には反応せず，ペアのドラッグ（PAIR_DRAG_TYPE）だけを受け取る
 */
export function PairDropZone({
  enabled,
  onDropPair,
  className = '',
  idleClassName = '',
  activeClassName = '',
  overClassName = '',
  children,
}: PairDropZoneProps) {
  const [isOver, setIsOver] = useState(false);

  const handleDragOver = (e: React.DragEvent) => {
    if (!enabled || !isPairDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setIsOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    // 枠の中の子要素へ移っただけのときは「上にいる」表示を消さない
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    setIsOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    setIsOver(false);
    if (!enabled) return;
    const pairKey = getPairDragKey(e.dataTransfer);
    if (pairKey === null) return;
    e.preventDefault();
    onDropPair(pairKey);
  };

  // ドラッグが枠の外で終わった（dragleave が来ない）ときに「上にいる」表示が残らないよう，enabled と合わせて判定する
  const stateClass = !enabled ? idleClassName : isOver ? overClassName : activeClassName;

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`${className} ${stateClass}`}
    >
      {children}
    </div>
  );
}

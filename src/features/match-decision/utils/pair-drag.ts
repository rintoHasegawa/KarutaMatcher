/**
 * ペアごとのドラッグ＆ドロップ（団体戦への出し入れ）で dataTransfer に載せる値の読み書き
 */

import type { DragEvent } from 'react';

import { PAIR_DRAG_TYPE } from '@/constants/team-match';

/** ドラッグするペアの添字を dataTransfer に載せる */
export function setPairDragData(dataTransfer: DataTransfer, pairIndex: number): void {
  dataTransfer.setData(PAIR_DRAG_TYPE, String(pairIndex));
  dataTransfer.effectAllowed = 'move';
}

/**
 * ペアのドラッグ中かを返す．
 * dragover では getData で値を読めないため，型（types）で判定する
 */
export function isPairDrag(dataTransfer: DataTransfer | null | undefined): boolean {
  return Array.from(dataTransfer?.types ?? []).includes(PAIR_DRAG_TYPE);
}

/**
 * 選手のドロップ先（ペアの選手・未割り当て・休み）の dragover で，ドラッグを選手の入れ替えとして受け取るかを決める．
 * ペアごとのドラッグ（団体戦への出し入れ）は選手の入れ替え先として受け取らない（preventDefault せず false）．
 * それ以外は移動として受け取り（preventDefault して dropEffect を move に）true を返す
 */
export function acceptPlayerDragOver(e: Pick<DragEvent, 'dataTransfer' | 'preventDefault'>): boolean {
  if (isPairDrag(e.dataTransfer)) return false;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  return true;
}

/** ドロップされたペアの添字を返す（ペアのドラッグでなければ null） */
export function getPairDragIndex(dataTransfer: DataTransfer | null | undefined): number | null {
  const raw = dataTransfer?.getData(PAIR_DRAG_TYPE);
  if (!raw) return null;
  const index = Number(raw);
  return Number.isInteger(index) && index >= 0 ? index : null;
}

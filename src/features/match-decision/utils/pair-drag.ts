/**
 * ペアごとのドラッグ＆ドロップ（団体戦への出し入れ）で dataTransfer に載せる値の読み書き
 */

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

/** ドロップされたペアの添字を返す（ペアのドラッグでなければ null） */
export function getPairDragIndex(dataTransfer: DataTransfer | null | undefined): number | null {
  const raw = dataTransfer?.getData(PAIR_DRAG_TYPE);
  if (!raw) return null;
  const index = Number(raw);
  return Number.isInteger(index) && index >= 0 ? index : null;
}

/**
 * 対戦決定画面のドラッグ＆ドロップの判定（ペアのキーは添字）．
 * dataTransfer の読み書きは試合の編集画面と共通の @/utils/pair-drag を使う
 */

import type { DragEvent } from 'react';

import { getPairDragKey, isPairDrag } from '@/utils/pair-drag';

export { isPairDrag };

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
  return parsePairIndex(getPairDragKey(dataTransfer));
}

/** ペアのドラッグのキーを添字に直す（0 以上の整数でなければ null） */
export function parsePairIndex(pairKey: string | null): number | null {
  if (!pairKey) return null;
  const index = Number(pairKey);
  return Number.isInteger(index) && index >= 0 ? index : null;
}

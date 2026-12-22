/**
 * ペアごとのドラッグ＆ドロップ（団体戦への出し入れ）で dataTransfer に載せる値の読み書き．
 * 対戦決定画面と試合の編集画面で共有する．ペアを表すキーは画面ごとに決める（対戦決定は添字，編集は対戦の ID）
 */

import { PAIR_DRAG_TYPE } from '@/constants/team-match';

/** ドラッグするペアのキーを dataTransfer に載せる */
export function setPairDragData(dataTransfer: DataTransfer, pairKey: string): void {
  dataTransfer.setData(PAIR_DRAG_TYPE, pairKey);
  dataTransfer.effectAllowed = 'move';
}

/**
 * ペアのドラッグ中かを返す．
 * dragover では getData で値を読めないため，型（types）で判定する
 */
export function isPairDrag(dataTransfer: DataTransfer | null | undefined): boolean {
  return Array.from(dataTransfer?.types ?? []).includes(PAIR_DRAG_TYPE);
}

/** ドロップされたペアのキーを返す（ペアのドラッグでなければ null） */
export function getPairDragKey(dataTransfer: DataTransfer | null | undefined): string | null {
  return dataTransfer?.getData(PAIR_DRAG_TYPE) || null;
}

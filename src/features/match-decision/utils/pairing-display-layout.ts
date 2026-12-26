/**
 * 決めた組み合わせの大きな表示の，列数と字の大きさを選ぶ（純粋関数）
 */

import {
  PAIRING_DISPLAY_BLOCK_GAP_ROWS,
  PAIRING_DISPLAY_LAYOUTS,
  type PairingDisplayLayout,
} from '@/constants/pairing-display';

import type { PairingSheet } from './pairing-text';

/** その段階で表示したときの行数の見積もり（折り返す長いチーム名・未対戦の名前も数える） */
function estimateRows({ blocks, others }: PairingSheet, { columns, charsPerLine }: PairingDisplayLayout): number {
  const textRows = (text: string) => Math.ceil(text.length / charsPerLine);
  const blockRows = blocks.map(
    ({ title, pairs }) => (title !== null ? textRows(title) : 0) + Math.ceil(pairs.length / columns),
  );
  const otherRows = others.length > 0 ? [others.reduce((sum, line) => sum + textRows(line), 0)] : [];
  const rows = [...blockRows, ...otherRows];
  return rows.reduce((sum, n) => sum + n, 0) + Math.max(rows.length - 1, 0) * PAIRING_DISPLAY_BLOCK_GAP_ROWS;
}

/**
 * スクロールせずに収まる中で，字が最も大きい段階を選ぶ
 * @returns 収まる段階．どれにも収まらなければ字の最も小さい段階（スクロールして見る）
 */
export function choosePairingDisplayLayout(sheet: PairingSheet): PairingDisplayLayout {
  return (
    PAIRING_DISPLAY_LAYOUTS.find((layout) => estimateRows(sheet, layout) <= layout.maxRows) ??
    PAIRING_DISPLAY_LAYOUTS[PAIRING_DISPLAY_LAYOUTS.length - 1]
  );
}

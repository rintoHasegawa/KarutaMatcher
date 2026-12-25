import { DELETED_PLAYER_LABEL } from '@/constants/player';
import type { PlayerStatistics } from '@/types/statistics';
import { buildCsv, type CsvCell } from '@/utils/csv';
import { formatDateRange, type DateRange } from '@/utils/month';

import { buildCrossTable, type CrossTableCell } from './statistics-cross-table';
import { hasWinRate } from './statistics-sort';

/** 画面と同じ選手名の表記 */
function playerLabel({ playerName, isDeleted }: PlayerStatistics): string {
  return isDeleted ? `${playerName}${DELETED_PLAYER_LABEL}` : playerName;
}

/** 統計の CSV の列（見出しと値の取り出し方） */
const COLUMNS: readonly { header: string; value: (stat: PlayerStatistics) => CsvCell }[] = [
  { header: '選手名', value: playerLabel },
  { header: '級', value: (s) => s.rank },
  { header: '区分', value: (s) => s.gradeLabel ?? null },
  { header: '対戦数', value: (s) => s.matchesPlayed },
  { header: '勝', value: (s) => s.wins },
  { header: '負', value: (s) => s.losses },
  { header: '未記録', value: (s) => s.unrecorded },
  { header: '勝率(%)', value: (s) => (hasWinRate(s) ? s.winRate : null) },
  { header: '参加日数', value: (s) => s.attendanceDays },
  { header: '休み', value: (s) => s.rests },
];

/** 選手ごとの統計の CSV を，受け取った順（画面の並び順）のまま組み立てる */
export function buildStatisticsCsv(statistics: readonly PlayerStatistics[]): string {
  return buildCsv(
    COLUMNS.map((column) => column.header),
    statistics.map((stat) => COLUMNS.map((column) => column.value(stat))),
  );
}

/** 統計の CSV のファイル名（例: 統計_2026年12月.csv） */
export function statisticsCsvFileName(range: DateRange): string {
  return `統計_${formatDateRange(range)}.csv`;
}

/** 自分自身のマス（空欄にすると，当たっていない相手と区別できない） */
const SELF_CELL = '―';

function crossCellText(cell: CrossTableCell): string | null {
  if (cell === 'self') return SELF_CELL;
  if (cell === null) return null;
  // 画面と同じ「2-1」では，表計算ソフトが日付に変えてしまう
  const record = `${cell.wins}勝${cell.losses}敗`;
  return cell.unrecorded > 0 ? `${record}(未記録${cell.unrecorded})` : record;
}

/** 対戦表の CSV を，受け取った順（画面の並び順）のまま組み立てる．マスは行の選手から見た勝敗 */
export function buildCrossTableCsv(statistics: readonly PlayerStatistics[]): string {
  const { rows } = buildCrossTable(statistics);
  return buildCsv(
    ['選手名', ...statistics.map(playerLabel)],
    rows.map(({ player, cells }) => [playerLabel(player), ...cells.map(crossCellText)]),
  );
}

/** 対戦表の CSV のファイル名（例: 対戦表_2026年12月.csv） */
export function crossTableCsvFileName(range: DateRange): string {
  return `対戦表_${formatDateRange(range)}.csv`;
}

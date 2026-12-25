import { DELETED_PLAYER_LABEL } from '@/constants/player';
import type { PlayerStatistics } from '@/types/statistics';
import { buildCsv, type CsvCell } from '@/utils/csv';
import { formatDateRange, type DateRange } from '@/utils/month';

import { hasWinRate } from './statistics-sort';

/** 統計の CSV の列（見出しと値の取り出し方） */
const COLUMNS: readonly { header: string; value: (stat: PlayerStatistics) => CsvCell }[] = [
  { header: '選手名', value: (s) => (s.isDeleted ? `${s.playerName}${DELETED_PLAYER_LABEL}` : s.playerName) },
  { header: '級', value: (s) => s.rank },
  { header: '区分', value: (s) => s.gradeLabel ?? null },
  { header: '対戦数', value: (s) => s.matchesPlayed },
  { header: '勝', value: (s) => s.wins },
  { header: '負', value: (s) => s.losses },
  { header: '未記録', value: (s) => s.unrecorded },
  { header: '勝率(%)', value: (s) => (hasWinRate(s) ? s.winRate : null) },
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

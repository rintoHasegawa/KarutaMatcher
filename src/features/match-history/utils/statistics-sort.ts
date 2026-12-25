import { RANK_VALUES } from '@/constants/match';
import { SORT_FIELDS, type SortField } from '@/constants/sort';
import type { PlayerStatistics } from '@/types/statistics';

type NumericColumn = 'matchesPlayed' | 'wins' | 'losses' | 'unrecorded' | 'winRate' | 'attendanceDays' | 'rests';

/** 見出しで並べ替えられる列（SortField をすべて含むため，設定のソート順をそのまま初期値にできる） */
export type StatisticsSortColumn = SortField | NumericColumn;

/** 統計の表の並び順 */
export type StatisticsSort = { column: StatisticsSortColumn; direction: 'asc' | 'desc' };

/** 統計の表の列（表示順） */
export const STATISTICS_COLUMNS: readonly {
  column: StatisticsSortColumn;
  label: string;
  /** 数値の列か（右寄せにし，最初に押したときは多い順にする） */
  numeric: boolean;
}[] = [
  { column: 'name', label: '選手名', numeric: false },
  { column: 'rank', label: '級', numeric: false },
  { column: 'grade', label: '区分', numeric: false },
  { column: 'matchesPlayed', label: '対戦数', numeric: true },
  { column: 'wins', label: '勝', numeric: true },
  { column: 'losses', label: '負', numeric: true },
  { column: 'unrecorded', label: '未記録', numeric: true },
  { column: 'winRate', label: '勝率', numeric: true },
  { column: 'attendanceDays', label: '参加日数', numeric: true },
  { column: 'rests', label: '休み', numeric: true },
];

const DIRECTION_LABELS = { asc: '昇順', desc: '降順' } as const;

function findColumn(column: StatisticsSortColumn) {
  return STATISTICS_COLUMNS.find((c) => c.column === column);
}

/** 勝率があるか（記録済みの対戦が無いと，値は 0 でも勝率は無い） */
export function hasWinRate({ wins, losses }: { wins: number; losses: number }): boolean {
  return wins + losses > 0;
}

/** 値の有無だけで順が決まるときの比較（無いほうを後ろにする）．どちらもあれば null */
function compareMissing(hasA: boolean, hasB: boolean): number | null {
  if (hasA && hasB) return null;
  return Number(hasB) - Number(hasA);
}

/**
 * 統計を並べ替える（元の配列は変えない）．
 * 区分の無い選手と勝率の無い選手は，その列ではどちらの向きでも最後に置く．
 * 数値の列は同じ値の選手が多いので，同順位は読みの順にする（それ以外の列の同順位は受け取った順のまま）
 */
export function sortStatistics(
  statistics: readonly PlayerStatistics[],
  { column, direction }: StatisticsSort,
): PlayerStatistics[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...statistics].sort((a, b) => {
    const kanaDiff = a.playerNameKana.localeCompare(b.playerNameKana);
    switch (column) {
      case 'name':
        return sign * kanaDiff;
      case 'rank':
        return sign * ((RANK_VALUES[a.rank] ?? 0) - (RANK_VALUES[b.rank] ?? 0));
      case 'grade':
        return (
          compareMissing(a.gradeSortOrder !== undefined, b.gradeSortOrder !== undefined) ??
          sign * ((a.gradeSortOrder ?? 0) - (b.gradeSortOrder ?? 0))
        );
      case 'winRate':
        return (
          (compareMissing(hasWinRate(a), hasWinRate(b)) ?? sign * (a.winRate - b.winRate)) || kanaDiff
        );
      default:
        return sign * (a[column] - b[column]) || kanaDiff;
    }
  });
}

/** 見出しを押した後の並び順を返す（今の列なら向きを入れ替え，別の列なら数値は降順・それ以外は昇順から始める） */
export function nextStatisticsSort(current: StatisticsSort, column: StatisticsSortColumn): StatisticsSort {
  if (current.column === column) {
    return { column, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { column, direction: findColumn(column)?.numeric ? 'desc' : 'asc' };
}

/** 並び順に当てはまるプルダウンの項目（プルダウンの項目はすべて昇順．当てはまるものが無ければ null） */
export function toSortField({ column, direction }: StatisticsSort): SortField | null {
  if (direction !== 'asc') return null;
  return SORT_FIELDS.find((field) => field.value === column)?.value ?? null;
}

/** 並び順の表記（例: 勝率(降順)） */
export function statisticsSortLabel({ column, direction }: StatisticsSort): string {
  return `${findColumn(column)?.label ?? column}(${DIRECTION_LABELS[direction]})`;
}

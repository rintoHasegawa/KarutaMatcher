'use client';

import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { SortFieldSelect } from '@/components/ui/SortFieldSelect';
import type { SortField } from '@/constants/sort';
import type { PlayerStatistics } from '@/types/statistics';
import { downloadCsv } from '@/utils/download-csv';
import { localDaysAgo, localToday } from '@/utils/local-date';
import { formatMonth } from '@/utils/month';

import {
  buildCrossTableCsv,
  buildStatisticsCsv,
  crossTableCsvFileName,
  statisticsCsvFileName,
} from '../utils/statistics-csv';
import {
  hasWinRate,
  nextStatisticsSort,
  sortStatistics,
  statisticsSortLabel,
  toSortField,
  STATISTICS_COLUMNS,
  type StatisticsSort,
  type StatisticsSortColumn,
} from '../utils/statistics-sort';
import {
  DEFAULT_STATISTICS_VIEW_MODE,
  STATISTICS_VIEW_MODES,
  type StatisticsViewMode,
} from '../utils/statistics-view-query';
import type { StatisticsFilter } from '../utils/types';
import { MonthNavigator } from './MonthNavigator';
import { StatisticsCrossTable } from './StatisticsCrossTable';
import { StatPlayerName } from './StatPlayerName';

type StatisticsViewProps = {
  statistics: PlayerStatistics[];
  filter: StatisticsFilter;
  /** 設定のソート順（先頭の項目を，利用者が並べ替えるまでの並び順に使う） */
  sortOrder?: SortField[];
  /** 読み込み中か（並び順と開いている詳細を保つため，読み込み中もこのコンポーネントは外さない） */
  loading?: boolean;
  /** 今の条件の統計がそろっていて，CSV を出力できるか */
  canExport?: boolean;
  onFilterChange: (filter: StatisticsFilter) => void;
  /** 選手ごとの成績と対戦表のどちらを出すか */
  viewMode?: StatisticsViewMode;
  onViewModeChange?: (viewMode: StatisticsViewMode) => void;
};

/** 期間プリセットボタン */
const PERIOD_PRESETS = [
  { label: '直近7日', days: 7 },
  { label: '直近30日', days: 30 },
  { label: '直近90日', days: 90 },
] as const;

/** プリセット期間（今日を含めて days 日分．例: 7 日なら 6 日前〜今日）の日付範囲を返す */
function presetDateRange(days: number): { dateFrom: string; dateTo: string } {
  const now = new Date();
  return {
    // 開始日・終了日とも含む範囲なので，days 日前からにすると days + 1 日分になる
    dateFrom: localDaysAgo(days - 1, now),
    dateTo: localToday(now),
  };
}

/** 統計表示メインコンポーネント */
export function StatisticsView({
  statistics,
  filter,
  sortOrder,
  loading = false,
  canExport = false,
  onFilterChange,
  viewMode = DEFAULT_STATISTICS_VIEW_MODE,
  onViewModeChange,
}: StatisticsViewProps) {
  const [expandedPlayerId, setExpandedPlayerId] = useState<string | null>(null);
  // 利用者が並べ替えるまでは，後から取得できた設定のソート順にも追従する
  const [selectedSort, setSelectedSort] = useState<StatisticsSort | null>(null);
  const sort = useMemo<StatisticsSort>(
    () => selectedSort ?? { column: sortOrder?.[0] ?? 'name', direction: 'asc' },
    [selectedSort, sortOrder],
  );
  const sortField = toSortField(sort);

  const sortedStatistics = useMemo(
    () => sortStatistics(statistics, sort),
    [statistics, sort],
  );
  // 休みの記録しか無い選手は，対戦表では行も列も空になるだけなので出さない
  const crossTableStatistics = useMemo(
    () => sortedStatistics.filter((stat) => stat.matchesPlayed > 0),
    [sortedStatistics],
  );
  const shownStatistics = viewMode === 'cross' ? crossTableStatistics : sortedStatistics;

  const handlePreset = (days: number) => {
    onFilterChange(presetDateRange(days));
  };

  const handleExport = () => {
    if (viewMode === 'cross') {
      downloadCsv(crossTableCsvFileName(filter), buildCrossTableCsv(shownStatistics));
      return;
    }
    downloadCsv(statisticsCsvFileName(filter), buildStatisticsCsv(shownStatistics));
  };

  const toggleExpand = (playerId: string) => {
    setExpandedPlayerId((prev) => (prev === playerId ? null : playerId));
  };

  return (
    <div>
      {/* フィルター */}
      <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
        <div className="mb-4">
          <MonthNavigator range={filter} onRangeChange={onFilterChange} />
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <Input
            id="stat-date-from"
            label="開始日"
            type="date"
            value={filter.dateFrom}
            onChange={(e) => onFilterChange({ ...filter, dateFrom: e.target.value })}
          />
          <Input
            id="stat-date-to"
            label="終了日"
            type="date"
            value={filter.dateTo}
            onChange={(e) => onFilterChange({ ...filter, dateTo: e.target.value })}
          />
          {/* 狭い幅ではボタンを縮めて文字を折り返すより，行ごと折り返す */}
          <div className="flex flex-wrap gap-2">
            {PERIOD_PRESETS.map((preset) => (
              <Button
                key={preset.days}
                variant="secondary"
                className="whitespace-nowrap"
                onClick={() => handlePreset(preset.days)}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </div>
      </div>

      {/* 表示切替（見た目は対戦履歴の「試合ごと」「日ごと」と同じにする） */}
      <div className="mb-3 flex gap-1">
        {STATISTICS_VIEW_MODES.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={viewMode === value}
            onClick={() => onViewModeChange?.(value)}
            className={`rounded px-3 py-1 text-xs font-medium transition-colors ${viewMode === value ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 並べ替え・出力 */}
      <div className="mb-4 flex items-center gap-2">
        <span className="text-sm text-gray-600">並べ替え:</span>
        <div className="w-36">
          {/* 見出しで選んだ並び順がプルダウンの項目に無いときは，その並び順の名前を出す */}
          <SortFieldSelect
            value={sortField ?? ''}
            onChange={(field) => setSelectedSort({ column: field, direction: 'asc' })}
            order={sortOrder}
            placeholder={sortField ? undefined : statisticsSortLabel(sort)}
          />
        </div>
        <Button
          variant="secondary"
          className="ml-auto whitespace-nowrap"
          disabled={!canExport || shownStatistics.length === 0}
          onClick={handleExport}
        >
          CSV 出力
        </Button>
      </div>

      {/* 統計テーブル */}
      {loading ? (
        <p className="py-8 text-center text-gray-500">読み込み中...</p>
      ) : shownStatistics.length === 0 ? (
        <p className="py-8 text-center text-gray-500">統計データがありません</p>
      ) : viewMode === 'cross' ? (
        <StatisticsCrossTable statistics={shownStatistics} />
      ) : (
        // 狭い画面では表の中だけを横スクロールさせ，選手名列を左端に固定して行の対応を見失わないようにする．
        // @container は詳細行の幅をスクロール領域の幅に合わせるため（PlayerStatRow 参照）
        <div className="@container overflow-x-auto">
          {/* 列を減らさない代わりに折り返しを禁止し，選手名・区分が 1 文字ずつ縦に折り返すのを防ぐ */}
          <table className="w-full border-collapse whitespace-nowrap bg-white text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left text-gray-600">
                {STATISTICS_COLUMNS.map(({ column, label, numeric }) => (
                  <SortableHeader
                    key={column}
                    label={label}
                    column={column}
                    sort={sort}
                    className={
                      column === 'name' ? `${STICKY_NAME_CELL} bg-gray-50` : `px-3 py-2 ${numeric ? 'text-right' : ''}`
                    }
                    onSort={() => setSelectedSort(nextStatisticsSort(sort, column))}
                  />
                ))}
              </tr>
            </thead>
            <tbody>
              {shownStatistics.map((stat) => (
                <PlayerStatRow
                  key={stat.playerId}
                  stat={stat}
                  isExpanded={expandedPlayerId === stat.playerId}
                  onToggle={() => toggleExpand(stat.playerId)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * 選手名列（左端に固定）のセル共通クラス．
 * 背景色は呼び出し側で付ける（下を流れる列が透けないようにするため必須）．
 * border-collapse ではセルの border が固定に追従しないため，右端の境界線は box-shadow で描き，横スクロールできることの目印にする
 */
const STICKY_NAME_CELL = 'sticky left-0 z-10 px-3 py-2 shadow-[1px_0_0_0_var(--color-gray-200)]';

const SORT_MARKS = { ascending: '▲', descending: '▼', none: '↕' } as const;

/** 押すと並べ替わる見出し（見た目と aria-sort は選手一覧の表と同じにする） */
function SortableHeader({
  label,
  column,
  sort,
  className,
  onSort,
}: {
  label: string;
  column: StatisticsSortColumn;
  sort: StatisticsSort;
  className: string;
  onSort: () => void;
}) {
  const sorted = sort.column !== column ? 'none' : sort.direction === 'asc' ? 'ascending' : 'descending';
  return (
    <th aria-label={label} aria-sort={sorted} className={className}>
      <button
        type="button"
        onClick={onSort}
        className="inline-flex items-center gap-1 rounded py-1 hover:text-blue-600"
      >
        {label}
        <span aria-hidden="true" className={`text-xs ${sorted === 'none' ? 'text-gray-500' : 'text-blue-600'}`}>
          {SORT_MARKS[sorted]}
        </span>
      </button>
    </th>
  );
}

/** 勝率の表記（記録済みの対戦が無いときは，全敗の 0% と区別できるよう「-」にする） */
function winRateText(stat: { wins: number; losses: number; winRate: number }): string {
  return hasWinRate(stat) ? `${stat.winRate}%` : '-';
}

/** 選手統計行 */
function PlayerStatRow({
  stat,
  isExpanded,
  onToggle,
}: {
  stat: PlayerStatistics;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr className="group border-b border-gray-200 hover:bg-gray-50">
        <td className={`${STICKY_NAME_CELL} bg-white font-medium group-hover:bg-gray-50`}>
          {/* セルの余白も押せるように，セルの padding を負の margin で打ち消してボタン側に付け直す */}
          <button
            type="button"
            aria-expanded={isExpanded}
            className="-mx-3 -my-2 flex w-[calc(100%+1.5rem)] cursor-pointer items-center gap-2 px-3 py-3 text-left hover:text-blue-600 hover:underline"
            onClick={onToggle}
          >
            <StatPlayerName name={stat.playerName} deleted={stat.isDeleted} />
            <span aria-hidden="true" className="text-xs text-gray-400">{isExpanded ? '▲' : '▼'}</span>
          </button>
        </td>
        <td className="px-3 py-2">{stat.rank}</td>
        <td className="px-3 py-2 text-gray-600">{stat.gradeLabel ?? '-'}</td>
        <td className="px-3 py-2 text-right">{stat.matchesPlayed}</td>
        <td className="px-3 py-2 text-right">{stat.wins}</td>
        <td className="px-3 py-2 text-right">{stat.losses}</td>
        <td className="px-3 py-2 text-right">{stat.unrecorded}</td>
        <td className="px-3 py-2 text-right font-medium">
          {winRateText(stat)}
        </td>
        <td className="px-3 py-2 text-right">{stat.attendanceDays}</td>
        <td className="px-3 py-2 text-right">{stat.rests}</td>
      </tr>
      {isExpanded && (
        <tr>
          <td colSpan={STATISTICS_COLUMNS.length} className="bg-gray-50 p-0">
            {/* 表が横スクロールしても詳細はスクロール領域の左端に留め，幅も見えている範囲に収める */}
            <div className="sticky left-0 w-[100cqw] px-4 py-3 whitespace-normal">
              <PlayerDetail stat={stat} />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

/** 選手詳細ビュー（直接対決・級別勝率・月別） */
function PlayerDetail({ stat }: { stat: PlayerStatistics }) {
  return (
    // 横に並べたとき表の罫線がつながって見えないよう，それぞれを枠で囲んで離す
    <div className="grid items-start gap-4 md:grid-cols-2 md:gap-8 xl:grid-cols-3">
      {/* 直接対決 */}
      <div className="rounded-lg border border-gray-200 bg-white p-3">
        <h4 className="mb-2 text-sm font-bold text-gray-700">直接対決</h4>
        {stat.headToHead.length === 0 ? (
          <p className="text-sm text-gray-500">データなし</p>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-gray-200 text-left text-gray-500">
                <th className="px-2 py-1">相手</th>
                <th className="px-2 py-1 text-right">対戦</th>
                <th className="px-2 py-1 text-right">勝</th>
                <th className="px-2 py-1 text-right">負</th>
              </tr>
            </thead>
            <tbody>
              {stat.headToHead.map((h2h) => (
                <tr key={h2h.opponentId} className="border-b border-gray-200">
                  <td className="px-2 py-1">
                    <StatPlayerName name={h2h.opponentName} deleted={h2h.opponentDeleted} />
                  </td>
                  <td className="px-2 py-1 text-right">{h2h.matches}</td>
                  <td className="px-2 py-1 text-right">{h2h.wins}</td>
                  <td className="px-2 py-1 text-right">{h2h.losses}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* 級別勝率 */}
      <div className="rounded-lg border border-gray-200 bg-white p-3">
        <h4 className="mb-2 text-sm font-bold text-gray-700">級別勝率</h4>
        {stat.gradeStats.length === 0 ? (
          <p className="text-sm text-gray-500">データなし</p>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-gray-200 text-left text-gray-500">
                <th className="px-2 py-1">級</th>
                <th className="px-2 py-1 text-right">対戦</th>
                <th className="px-2 py-1 text-right">勝</th>
                <th className="px-2 py-1 text-right">勝率</th>
              </tr>
            </thead>
            <tbody>
              {stat.gradeStats.map((gs) => (
                <tr key={gs.rank} className="border-b border-gray-200">
                  <td className="px-2 py-1">{gs.rank}</td>
                  <td className="px-2 py-1 text-right">{gs.matches}</td>
                  <td className="px-2 py-1 text-right">{gs.wins}</td>
                  <td className="px-2 py-1 text-right">{gs.winRate}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* 月別（対戦か休みのある選手だけが表に出るので，0 件にはならない） */}
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white p-3">
        <h4 className="mb-2 text-sm font-bold text-gray-700">月別</h4>
        {/* 列が多いので，狭い幅では見出しを 1 文字ずつ折り返さず，枠の中で横スクロールさせる */}
        <table className="w-full border-collapse text-xs whitespace-nowrap">
          <thead>
            <tr className="border-b border-gray-200 text-left text-gray-500">
              <th className="px-2 py-1">月</th>
              <th className="px-2 py-1 text-right">対戦</th>
              <th className="px-2 py-1 text-right">勝</th>
              <th className="px-2 py-1 text-right">負</th>
              <th className="px-2 py-1 text-right">勝率</th>
              <th className="px-2 py-1 text-right">参加日数</th>
              <th className="px-2 py-1 text-right">休み</th>
            </tr>
          </thead>
          <tbody>
            {stat.monthlyStats.map((ms) => (
              <tr key={ms.month} className="border-b border-gray-200">
                <td className="px-2 py-1">{formatMonth(ms.month)}</td>
                <td className="px-2 py-1 text-right">{ms.matchesPlayed}</td>
                <td className="px-2 py-1 text-right">{ms.wins}</td>
                <td className="px-2 py-1 text-right">{ms.losses}</td>
                <td className="px-2 py-1 text-right">{winRateText(ms)}</td>
                <td className="px-2 py-1 text-right">{ms.attendanceDays}</td>
                <td className="px-2 py-1 text-right">{ms.rests}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

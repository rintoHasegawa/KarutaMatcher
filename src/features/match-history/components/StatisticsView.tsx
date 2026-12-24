'use client';

import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { SortFieldSelect } from '@/components/ui/SortFieldSelect';
import { RANK_VALUES } from '@/constants/match';
import { DELETED_PLAYER_LABEL } from '@/constants/player';
import type { SortField } from '@/constants/sort';
import type { PlayerStatistics } from '@/types/statistics';
import { localDaysAgo, localToday } from '@/utils/local-date';
import type { StatisticsFilter } from '../utils/types';

type StatisticsViewProps = {
  statistics: PlayerStatistics[];
  filter: StatisticsFilter;
  sortOrder?: SortField[];
  onFilterChange: (filter: StatisticsFilter) => void;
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

/** 統計をソートする */
function sortStatistics(statistics: PlayerStatistics[], sortField: SortField): PlayerStatistics[] {
  return [...statistics].sort((a, b) => {
    switch (sortField) {
      case 'rank':
        return (RANK_VALUES[a.rank] ?? 0) - (RANK_VALUES[b.rank] ?? 0);
      case 'grade':
        return (a.gradeSortOrder ?? Infinity) - (b.gradeSortOrder ?? Infinity);
      default:
        return a.playerNameKana.localeCompare(b.playerNameKana);
    }
  });
}

/** 統計表示メインコンポーネント */
export function StatisticsView({ statistics, filter, sortOrder, onFilterChange }: StatisticsViewProps) {
  const [expandedPlayerId, setExpandedPlayerId] = useState<string | null>(null);
  const [sortField, setSortField] = useState<SortField>(sortOrder?.[0] ?? 'name');

  // sortOrder プロップの先頭が変わったら sortField を追従させる（レンダー中の調整）
  const desiredSortField = sortOrder?.[0];
  const [prevSortField, setPrevSortField] = useState(desiredSortField);
  if (desiredSortField !== prevSortField) {
    setPrevSortField(desiredSortField);
    if (desiredSortField) setSortField(desiredSortField);
  }

  const sortedStatistics = useMemo(
    () => sortStatistics(statistics, sortField),
    [statistics, sortField],
  );

  const handlePreset = (days: number) => {
    onFilterChange(presetDateRange(days));
  };

  const handleResetFilter = () => {
    onFilterChange({ dateFrom: '', dateTo: '' });
  };

  const toggleExpand = (playerId: string) => {
    setExpandedPlayerId((prev) => (prev === playerId ? null : playerId));
  };

  return (
    <div>
      {/* フィルター */}
      <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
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
            <Button variant="ghost" className="whitespace-nowrap" onClick={handleResetFilter}>
              全期間
            </Button>
          </div>
        </div>
      </div>

      {/* 並べ替え */}
      <div className="mb-4 flex items-center gap-2">
        <span className="text-sm text-gray-600">並べ替え:</span>
        <div className="w-36">
          <SortFieldSelect value={sortField} onChange={setSortField} order={sortOrder} />
        </div>
      </div>

      {/* 統計テーブル */}
      {sortedStatistics.length === 0 ? (
        <p className="py-8 text-center text-gray-500">統計データがありません</p>
      ) : (
        // 狭い画面では表の中だけを横スクロールさせ，選手名列を左端に固定して行の対応を見失わないようにする．
        // @container は詳細行の幅をスクロール領域の幅に合わせるため（PlayerStatRow 参照）
        <div className="@container overflow-x-auto">
          {/* 列を減らさない代わりに折り返しを禁止し，選手名・区分が 1 文字ずつ縦に折り返すのを防ぐ */}
          <table className="w-full border-collapse whitespace-nowrap bg-white text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left text-gray-600">
                <th className={`${STICKY_NAME_CELL} bg-gray-50`}>選手名</th>
                <th className="px-3 py-2">級</th>
                <th className="px-3 py-2">区分</th>
                <th className="px-3 py-2 text-right">対戦数</th>
                <th className="px-3 py-2 text-right">勝</th>
                <th className="px-3 py-2 text-right">負</th>
                <th className="px-3 py-2 text-right">未記録</th>
                <th className="px-3 py-2 text-right">勝率</th>
              </tr>
            </thead>
            <tbody>
              {sortedStatistics.map((stat) => (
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

/** 選手名を表示する（削除済みの場合は対戦履歴の一覧と同じく表記を付けてグレーにする） */
function StatPlayerName({ name, deleted }: { name: string; deleted: boolean }) {
  if (deleted) {
    return <span className="text-gray-400">{name}{DELETED_PLAYER_LABEL}</span>;
  }
  return <>{name}</>;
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
          {stat.matchesPlayed > 0 ? `${stat.winRate}%` : '-'}
        </td>
      </tr>
      {isExpanded && (
        <tr>
          <td colSpan={8} className="bg-gray-50 p-0">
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

/** 選手詳細ビュー（直接対決・級別勝率） */
function PlayerDetail({ stat }: { stat: PlayerStatistics }) {
  return (
    // 横に並べたとき 2 つの表の罫線がつながって見えないよう，それぞれを枠で囲んで離す
    <div className="grid items-start gap-4 md:grid-cols-2 md:gap-8">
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
    </div>
  );
}

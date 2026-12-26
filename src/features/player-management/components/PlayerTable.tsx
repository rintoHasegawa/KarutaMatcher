'use client';

import Link from 'next/link';

import { LastChangeLink } from '@/components/ui/LastChangeLink';
import { RankBadge } from '@/components/ui/RankBadge';
import { RoleGuard } from '@/components/ui/RoleGuard';
import { PLAYER_MESSAGES } from '@/constants/messages';
import { orgPath } from '@/constants/org';
import { GUEST_PLAYER_LABEL, REGULAR_PLAYER_LABEL, UNSET_GRADE_LABEL } from '@/constants/player';
import type { ActiveFilter } from '@/constants/player';
import { useOrgId } from '@/contexts/org-context';

import type { PlayerSelection } from '../hooks/use-player-selection';
import type { PlayerTableView } from '../hooks/use-player-table-view';
import type { PlayerWithGrade } from '../hooks/use-players';
import { getPlayerFilterOptions, getVisiblePlayers, hasPlayerFilters } from '../utils/player-table-view';
import type { PlayerFilterColumn, PlayerSortColumn } from '../utils/player-table-view';

import { ColumnFilterMenu } from './ColumnFilterMenu';

const SORT_MARKS = { ascending: '▲', descending: '▼', none: '↕' } as const;

type PlayerTableProps = {
  /** 列の絞り込みを掛ける前の一覧（読みの昇順） */
  players: PlayerWithGrade[];
  /** 並び順と列の絞り込み */
  view: PlayerTableView;
  activeFilter?: ActiveFilter;
  /** 検索・アクティブの絞り込み中か（列の絞り込みは含まない。0 件のときの文言を「登録されていない」と「一致しない」で分ける） */
  isFiltered?: boolean;
  /** 行の選択（渡すと，編集できるロールにチェックを出す） */
  selection?: PlayerSelection;
  onDelete: (player: PlayerWithGrade) => void;
};

/** 選手一覧テーブル（名前・区分・級・種別を表示し、見出しで並べ替えと絞り込みをする。編集できるロールには、名前から編集画面へのリンクと削除操作を提供する） */
export function PlayerTable({ players, view, activeFilter, isFiltered = false, selection, onDelete }: PlayerTableProps) {
  const orgId = useOrgId();
  const { sort, filters } = view;
  const visiblePlayers = getVisiblePlayers(players, view);
  const selectedIds = new Set(selection?.selectedIds);

  const clearAllButton = hasPlayerFilters(filters) && (
    <button type="button" onClick={view.clearAllFilters} className="text-sm text-blue-600 hover:underline">
      列の絞り込みをすべて解除
    </button>
  );

  if (players.length === 0) {
    return (
      <>
        {clearAllButton && <div className="text-right">{clearAllButton}</div>}
        <p className="py-8 text-center text-gray-500">{isFiltered ? PLAYER_MESSAGES.noMatch : PLAYER_MESSAGES.empty}</p>
      </>
    );
  }

  function renderHeader(label: string, column: PlayerSortColumn, filterColumn?: PlayerFilterColumn) {
    const sorted = sort.column !== column ? 'none' : sort.direction === 'asc' ? 'ascending' : 'descending';
    return (
      // aria-label が無いと，中の絞り込みのボタンや一覧の文字まで見出しの名前として読み上げられる
      <th aria-label={label} aria-sort={sorted} className="px-4 py-2 font-medium text-gray-700">
        <div className="flex items-center gap-1 whitespace-nowrap">
          <button
            type="button"
            onClick={() => view.toggleSort(column)}
            className="flex items-center gap-1 rounded py-1 hover:text-blue-600"
          >
            {label}
            <span aria-hidden="true" className={`text-xs ${sorted === 'none' ? 'text-gray-500' : 'text-blue-600'}`}>
              {SORT_MARKS[sorted]}
            </span>
          </button>
          {filterColumn && (
            <ColumnFilterMenu
              columnLabel={label}
              options={getPlayerFilterOptions(players, filterColumn, filters[filterColumn])}
              selected={filters[filterColumn]}
              onToggle={(option) => view.toggleFilter(filterColumn, option)}
              onClear={() => view.clearFilter(filterColumn)}
            />
          )}
        </div>
      </th>
    );
  }

  return (
    <>
      {/* 選んだ瞬間に表と開いている一覧が下へずれないよう，ボタンが無いときも高さを空けておく */}
      <div className="mb-1 h-6 text-right">{clearAllButton}</div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse bg-white text-sm">
          <thead>
            <tr className="border-b bg-gray-50 text-left">
              {selection && (
                <RoleGuard roles={['admin', 'master', 'editor']}>
                  <th className="w-px py-2 pl-4">
                    <input
                      type="checkbox"
                      aria-label="表示中の全員を選択"
                      checked={selection.isAllSelected}
                      disabled={visiblePlayers.length === 0}
                      ref={(el) => {
                        // 一部だけ選んだ状態は，属性では指定できない
                        if (el) el.indeterminate = selection.selectedIds.length > 0 && !selection.isAllSelected;
                      }}
                      onChange={selection.toggleAll}
                      className="h-4 w-4 rounded border-gray-300 align-middle"
                    />
                  </th>
                </RoleGuard>
              )}
              {renderHeader('名前', 'name')}
              {renderHeader('区分', 'grade', 'grade')}
              {renderHeader('級', 'rank', 'rank')}
              {renderHeader('種別', 'kind', 'kind')}
              <RoleGuard roles={['admin', 'master', 'editor']}>
                <th className="whitespace-nowrap px-4 py-3 font-medium text-gray-700">操作</th>
              </RoleGuard>
            </tr>
          </thead>
          <tbody>
            {visiblePlayers.map((player) => (
              <tr key={player.id} className={`border-b hover:bg-gray-50 ${activeFilter === 'all' && !player.is_active ? 'opacity-50' : ''}`}>
                {selection && (
                  <RoleGuard roles={['admin', 'master', 'editor']}>
                    <td className="w-px py-3 pl-4">
                      <input
                        type="checkbox"
                        aria-label={`${player.name} を選択`}
                        checked={selectedIds.has(player.id)}
                        onChange={() => selection.toggle(player.id)}
                        className="h-4 w-4 rounded border-gray-300 align-middle"
                      />
                    </td>
                  </RoleGuard>
                )}
                <td className="px-4 py-3">
                  <RoleGuard roles={['admin', 'master', 'editor']} fallback={<div className="whitespace-nowrap">{player.name}</div>}>
                    {/* すぐ下の変更履歴へのリンクと押し間違えないよう、文字の周りまで押せるようにする */}
                    <Link
                      href={orgPath(orgId, `/players/${player.id}/edit`)}
                      title={`${player.name} を編集`}
                      className="-mx-2 -mt-2 inline-block whitespace-nowrap px-2 pb-1 pt-2 text-blue-600 underline decoration-blue-300 underline-offset-2 hover:decoration-blue-600"
                    >
                      {player.name}
                    </Link>
                  </RoleGuard>
                  {/* だれがいつ変えたかを辿れるよう，その選手だけの変更履歴への入口を小さく添える */}
                  <LastChangeLink table="players" recordId={player.id} />
                </td>
                <td className="px-4 py-3 text-gray-600">{player.grade_options?.label ?? UNSET_GRADE_LABEL}</td>
                <td className="px-4 py-3">
                  <RankBadge rank={player.rank} />
                </td>
                <td className="px-4 py-3 text-gray-600">
                  {player.is_guest ? (
                    <span className="whitespace-nowrap text-orange-700">
                      {player.guest_org_name || GUEST_PLAYER_LABEL}
                    </span>
                  ) : (
                    REGULAR_PLAYER_LABEL
                  )}
                </td>
                <RoleGuard roles={['admin', 'master', 'editor']}>
                  <td className="px-4 py-3">
                    <button onClick={() => onDelete(player)} className="whitespace-nowrap text-red-700 hover:underline">
                      削除
                    </button>
                  </td>
                </RoleGuard>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {visiblePlayers.length === 0 && <p className="py-8 text-center text-gray-500">{PLAYER_MESSAGES.noMatch}</p>}
    </>
  );
}

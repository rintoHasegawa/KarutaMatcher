'use client';

import { memo, useMemo, useState, type MouseEvent } from 'react';

import type { PlayerStatistics } from '@/types/statistics';

import {
  buildCrossTable,
  describeCrossTableCell,
  type CrossTableCell,
  type CrossTableRow,
} from '../utils/statistics-cross-table';
import { StatPlayerName } from './StatPlayerName';

type StatisticsCrossTableProps = {
  /** 表に出す選手（行・列ともこの順に並べる） */
  statistics: PlayerStatistics[];
};

/** border-collapse では線が固定した見出しに付いてこないため，間隔 0 の separate にして各マスの右と下に線を引く */
const CELL_BORDER = 'border-r border-b border-gray-200';

/** 対戦表（だれとだれが何回当たり，どちらが勝ったかの一覧） */
export function StatisticsCrossTable({ statistics }: StatisticsCrossTableProps) {
  const { rows, hiddenMatches } = useMemo(() => buildCrossTable(statistics), [statistics]);
  // マウスを乗せている列（0 は選手名の列）．行は CSS の hover だけで示す
  const [hoveredColumn, setHoveredColumn] = useState<number | null>(null);

  const handleMouseOver = (e: MouseEvent<HTMLTableElement>) => {
    const cell = (e.target as Element).closest<HTMLTableCellElement>('td, th');
    setHoveredColumn(cell?.cellIndex ?? null);
  };

  return (
    <div className="space-y-2">
      <p className="text-xs text-gray-500">
        左の選手から見た「勝-負」です．空のマスは，選んでいる期間に当たっていない組み合わせです．
      </p>
      {hiddenMatches > 0 && (
        <p className="text-xs text-gray-600">
          ※ 状態の絞り込みで表に出ていない選手との対戦が {hiddenMatches} 回あります．
        </p>
      )}
      {/* マウスが無くてもスクロールできるよう，キーボードで選べるようにする */}
      <div
        role="region"
        aria-label="対戦表"
        tabIndex={0}
        className="isolate max-h-[75dvh] w-fit max-w-full overflow-auto border-t border-l border-gray-200"
      >
        <table
          className="border-separate border-spacing-0 bg-white text-sm whitespace-nowrap"
          onMouseOver={handleMouseOver}
          onMouseLeave={() => setHoveredColumn(null)}
        >
          <colgroup>
            <col />
            {statistics.map((opponent, index) => (
              <col key={opponent.playerId} className={hoveredColumn === index + 1 ? 'bg-blue-50' : undefined} />
            ))}
          </colgroup>
          <thead>
            <tr className="text-gray-600">
              <th
                scope="col"
                className={`${CELL_BORDER} sticky top-0 left-0 z-30 bg-gray-50 px-3 py-2 text-left align-bottom`}
              >
                選手名
              </th>
              {statistics.map((opponent, index) => (
                <th
                  key={opponent.playerId}
                  scope="col"
                  className={`${CELL_BORDER} sticky top-0 z-20 px-1 py-2 align-bottom font-medium ${hoveredColumn === index + 1 ? 'bg-blue-100' : 'bg-gray-50'}`}
                >
                  {/* 人数が多くても列の幅が名前の長さで広がらないよう，4 文字ごとに折り返す */}
                  <span className="mx-auto block w-[4em] text-xs leading-tight break-all whitespace-normal">
                    <StatPlayerName name={opponent.playerName} deleted={opponent.isDeleted} />
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <CrossTableBody rows={rows} />
        </table>
      </div>
    </div>
  );
}

/** 表の本体．マウスの移動で列の強調が変わるたびに全部のマスを描き直さないよう memo にする */
const CrossTableBody = memo(function CrossTableBody({ rows }: { rows: CrossTableRow[] }) {
  return (
    <tbody>
      {rows.map(({ player, cells }) => (
        <tr key={player.playerId} className="group hover:bg-blue-50">
          <th
            scope="row"
            className={`${CELL_BORDER} sticky left-0 z-10 bg-white px-3 py-2 text-left font-medium group-hover:bg-blue-100`}
          >
            <StatPlayerName name={player.playerName} deleted={player.isDeleted} />
          </th>
          {cells.map((cell, index) => (
            <CrossTableCellView
              key={rows[index].player.playerId}
              playerName={player.playerName}
              opponentName={rows[index].player.playerName}
              cell={cell}
            />
          ))}
        </tr>
      ))}
    </tbody>
  );
});

function CrossTableCellView({
  playerName,
  opponentName,
  cell,
}: {
  playerName: string;
  opponentName: string;
  cell: CrossTableCell;
}) {
  if (cell === 'self') {
    return <td aria-label="自分自身" className={`${CELL_BORDER} bg-gray-200`} />;
  }
  const description = describeCrossTableCell(playerName, opponentName, cell);
  return (
    <td
      title={description}
      aria-label={description}
      className={`${CELL_BORDER} h-10 min-w-12 px-1 text-center tabular-nums`}
    >
      {cell && (
        <>
          {cell.wins}-{cell.losses}
          {cell.unrecorded > 0 && (
            <span className="block text-[10px] leading-tight text-gray-500">未記録{cell.unrecorded}</span>
          )}
        </>
      )}
    </td>
  );
}

import type { ReactNode } from 'react';

import { PairDragHandle } from '@/components/team-match/PairDragHandle';
import { DeletedBadge } from '@/components/ui/DeletedBadge';
import { SharedFieldStatus } from '@/components/ui/SharedFieldStatus';
import type { CompositionHandlers } from '@/hooks/use-shared-form';

import { CARD_TABLE_BODY_CLASS, CARD_TABLE_ROW_CLASS } from '../utils/card-table';
import type { MatchEditData, ResultEditState } from '../utils/types';

/** 入力途中の内容を共有しているときの，欄ごとの状態 */
export type ResultEditSharing = {
  /** 「○○さんが入力中」（いなければ null） */
  typingLabel: (matchId: string, field: keyof ResultEditState) => string | null;
  /** 保存がぶつかった欄の，今の保存済みの内容（ぶつかっていなければ null） */
  conflictLabel: (matchId: string, field: keyof ResultEditState) => string | null;
  /** 日本語入力の変換中に，ほかの人の入力で変換が壊れないようにするためのハンドラー */
  compositionHandlers: (matchId: string, field: keyof ResultEditState) => CompositionHandlers | undefined;
};

type ResultEditTableProps = {
  matches: MatchEditData[];
  edits: Map<string, ResultEditState>;
  onUpdateEdit: (id: string, field: keyof ResultEditState, value: string | null) => void;
  /** 行の末尾に足す操作（団体戦の中のペアの「左右を入れ替え」「団体戦から外す」等．省略時は列を出さない） */
  renderRowActions?: (match: MatchEditData) => ReactNode;
  /** 行の先頭に出す，団体戦へ出し入れするための取っ手（省略時は列を出さない） */
  pairDrag?: {
    /** 掴めないようにする（入力を始めた途端に列が消えて表がずれないよう，取っ手は残して無効にする） */
    disabled: boolean;
    onStart: (matchId: string) => void;
    onEnd: () => void;
  };
  /** 共同編集の状態（省略時は出さない） */
  sharing?: ResultEditSharing;
};

/** 試合の結果（勝者・枚数差・備考）の編集表 */
export function ResultEditTable({ matches, edits, onUpdateEdit, renderRowActions, pairDrag, sharing }: ResultEditTableProps) {
  // 操作の列がある表は固定幅の列だけで 600px になり，タブレット幅では備考欄が潰れてボタンと重なる．
  // 1024px（lg）未満では選手の列と余白を詰めて，備考に幅を残す
  const compact = Boolean(renderRowActions);
  const playerColClass = compact ? 'w-[7.5rem] lg:w-[11rem]' : 'w-[11rem]';
  const cellPaddingClass = compact ? 'sm:px-1.5 lg:px-3' : 'sm:px-3';
  const playerButtonPaddingClass = compact ? 'px-3 sm:max-lg:px-2' : 'px-3';

  return (
    // 640px（sm）未満では同じ表を対戦ごとのカードとして表示する（Issue #154．MatchAddForm と同じ方針）．
    // 入力欄・id・label を二重に描画しないよう要素は 1 組だけ置き，max-sm: の表示切り替えで見た目だけを変える
    <table className="w-full text-sm max-sm:block sm:table-fixed sm:rounded-lg sm:border sm:border-gray-200 sm:bg-white">
      <colgroup className="max-sm:hidden">
        {pairDrag && <col className="w-6" />}
        <col className={playerColClass} />
        <col className="w-[5rem]" />
        <col className={playerColClass} />
        <col />
        {renderRowActions && <col className="w-[9rem]" />}
      </colgroup>
      <thead className="max-sm:hidden">
        <tr className="border-b border-gray-200 bg-gray-50 text-gray-600">
          {pairDrag && (
            <th className="py-2">
              <span className="sr-only">移動</span>
            </th>
          )}
          <th className="px-3 py-2 text-center">選手1</th>
          <th className="px-2 py-2 text-center">枚差</th>
          <th className="px-3 py-2 text-center">選手2</th>
          <th className="px-3 py-2 text-center">備考</th>
          {renderRowActions && <th className="px-2 py-2 text-center">操作</th>}
        </tr>
      </thead>
      <tbody className={`${CARD_TABLE_BODY_CLASS} sm:divide-y sm:divide-gray-200`}>
      {matches.map((match) => {
        const edit = edits.get(match.id);
        if (!edit) return null;
        const player1Name = match.player1?.name ?? '不明';
        const player2Name = match.player2?.name ?? '不明';

        const winnerName =
          edit.winnerId === match.player1_id ? player1Name : edit.winnerId === match.player2_id ? player2Name : null;

        const statusOf = (field: keyof ResultEditState) => (
          <SharedFieldStatus
            typing={sharing?.typingLabel(match.id, field)}
            conflict={sharing?.conflictLabel(match.id, field)}
          />
        );

        // カードでは「選手1→選手2→勝者→枚数差→備考」の順に縦に並べる．
        // DOM は表の列順（選手1・枚差・選手2・備考）のままなので order で並べ替える
        return (
          <tr
            key={match.id}
            data-pair-card
            className={CARD_TABLE_ROW_CLASS}
          >
            {pairDrag && (
              <td className="max-sm:order-first max-sm:block sm:py-2 sm:pl-1">
                <span className="flex">
                  <PairDragHandle
                    pairKey={match.id}
                    disabled={pairDrag.disabled}
                    onDragStart={() => pairDrag.onStart(match.id)}
                    onDragEnd={pairDrag.onEnd}
                  />
                </span>
              </td>
            )}
            <td className={`overflow-hidden max-sm:order-1 max-sm:block sm:py-2 sm:text-right ${cellPaddingClass}`}>
              <span className="mb-1 block text-xs text-gray-500 sm:hidden">選手1</span>
              <button
                type="button"
                className={`block w-full truncate rounded-md border py-1.5 text-sm transition-colors ${playerButtonPaddingClass} ${
                  edit.winnerId === match.player1_id
                    ? 'border-green-500 bg-green-100 font-bold text-green-700'
                    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                }`}
                onClick={() => onUpdateEdit(match.id, 'winnerId', edit.winnerId === match.player1_id ? null : match.player1_id)}
              >
                {player1Name}
                {match.player1?.deleted_at && <DeletedBadge />}
              </button>
              {statusOf('winnerId')}
            </td>
            <td className="max-sm:order-4 max-sm:block sm:px-2 sm:py-2 sm:text-center">
              <label htmlFor={`diff-${match.id}`} className="mb-1 block text-xs text-gray-500 sm:sr-only">
                枚数差
              </label>
              <input
                id={`diff-${match.id}`}
                type="text"
                inputMode="numeric"
                value={edit.cardDiff}
                onChange={(e) => onUpdateEdit(match.id, 'cardDiff', e.target.value.replace(/[^0-9]/g, ''))}
                className="w-16 rounded-md border border-gray-300 px-2 py-1.5 text-center text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="-"
                {...sharing?.compositionHandlers(match.id, 'cardDiff')}
              />
              {statusOf('cardDiff')}
            </td>
            <td className={`overflow-hidden max-sm:order-2 max-sm:block sm:py-2 ${cellPaddingClass}`}>
              <span className="mb-1 block text-xs text-gray-500 sm:hidden">選手2</span>
              <button
                type="button"
                className={`block w-full truncate rounded-md border py-1.5 text-sm transition-colors ${playerButtonPaddingClass} ${
                  edit.winnerId === match.player2_id
                    ? 'border-green-500 bg-green-100 font-bold text-green-700'
                    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                }`}
                onClick={() => onUpdateEdit(match.id, 'winnerId', edit.winnerId === match.player2_id ? null : match.player2_id)}
              >
                {player2Name}
                {match.player2?.deleted_at && <DeletedBadge />}
              </button>
            </td>
            {/* 表では勝者を選手ボタンの色だけで示すが，縦に並ぶカードでは分かりにくいので文字でも出す */}
            <td className="text-xs text-gray-600 max-sm:order-3 max-sm:block sm:hidden">
              勝者: {winnerName ?? '未選択（勝った選手をタップ）'}
            </td>
            <td className={`max-sm:order-5 max-sm:block sm:py-2 ${cellPaddingClass}`}>
              <label htmlFor={`note-${match.id}`} className="mb-1 block text-xs text-gray-500 sm:sr-only">
                備考
              </label>
              <input
                id={`note-${match.id}`}
                type="text"
                value={edit.note}
                onChange={(e) => onUpdateEdit(match.id, 'note', e.target.value)}
                className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="備考"
                {...sharing?.compositionHandlers(match.id, 'note')}
              />
              {statusOf('note')}
            </td>
            {renderRowActions && (
              <td className="max-sm:order-6 max-sm:block sm:px-2 sm:py-2">{renderRowActions(match)}</td>
            )}
          </tr>
        );
      })}
      </tbody>
    </table>
  );
}

'use client';

import type { ReactNode } from 'react';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import { CloseIcon } from '@/components/icons/CloseIcon';
import { EditIcon } from '@/components/icons/EditIcon';

import type { MatchEditData, PairingEdit, PairingSelection, EditPlayer } from '../utils/types';
import { PairingPlayerButton } from './PairingPlayerButton';
import { PlayerCandidateList } from './PlayerCandidateList';

export type PairingPairTableProps = {
  /** この表に出す保存済みのペア（個人戦だけ・1 つの団体戦だけ等，試合の一部でもよい） */
  matches: MatchEditData[];
  pairingEdits: Map<string, PairingEdit>;
  deletedIds: Set<string>;
  /** 保存前に追加したペア */
  newPairs: PairingEdit[];
  pairingSelection: PairingSelection;
  playerName: (id: string) => string;
  isDeletedPlayer: (id: string) => boolean;
  onSelectPlayer: (matchId: string, position: 'player1' | 'player2') => void;
  onDragSwap: (srcMatchId: string, srcPos: 'player1' | 'player2', dstMatchId: string, dstPos: 'player1' | 'player2') => void;
  onDeletePair: (matchId: string) => void;
  onUndoDelete: (matchId: string) => void;
  onRemoveNewPair: (index: number) => void;
  // 選手変更
  replacingPlayer: { matchId: string; position?: 'player1' | 'player2' } | null;
  replaceSearch: string;
  replaceCandidate: string | null;
  replaceSearchResults: EditPlayer[];
  onStartReplace: (matchId: string) => void;
  onCancelReplace: () => void;
  onReplaceSearchChange: (query: string) => void;
  onSelectCandidate: (playerId: string) => void;
  onConfirmReplace: () => void;
  onSelectReplacePosition: (matchId: string, position: 'player1' | 'player2') => void;
  /** ペアの行の下に足す操作（団体戦の「左右を入れ替え」「団体戦から外す」等） */
  renderPairActions?: (match: MatchEditData) => ReactNode;
};

/**
 * 組み合わせの編集のペアの表．
 * 編集の状態は持たず，選手の位置を matchId（追加したペアは new-N）と position で伝えるだけなので，
 * 同じ画面に複数並べても（団体戦ごと・個人戦），表をまたいだ選手の入れ替えができる
 */
export function PairingPairTable({
  matches,
  pairingEdits,
  deletedIds,
  newPairs,
  pairingSelection,
  playerName,
  isDeletedPlayer,
  onSelectPlayer,
  onDragSwap,
  onDeletePair,
  onUndoDelete,
  onRemoveNewPair,
  replacingPlayer,
  replaceSearch,
  replaceCandidate,
  replaceSearchResults,
  onStartReplace,
  onCancelReplace,
  onReplaceSearchChange,
  onSelectCandidate,
  onConfirmReplace,
  onSelectReplacePosition,
  renderPairActions,
}: PairingPairTableProps) {
  const playerButtonProps = {
    pairingSelection,
    replacingPlayer,
    onSelectPlayer,
    onDragSwap,
    onSelectReplacePosition,
  };

  const renderReplaceRow = (key: string, targetName: string) => (
    <tr key={key} className="bg-blue-50">
      <td colSpan={4} className="px-3 py-2">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Input
              value={replaceSearch}
              onChange={(e) => onReplaceSearchChange(e.target.value)}
              className="w-48"
              placeholder={PLAYER_SEARCH_PLACEHOLDER}
              autoFocus
            />
            <span className="text-xs text-gray-500">
              {targetName} を変更
            </span>
            {replaceCandidate && (
              <Button onClick={onConfirmReplace}>
                確定
              </Button>
            )}
            <button type="button" onClick={onCancelReplace} className="text-xs text-gray-500 hover:underline">
              キャンセル
            </button>
          </div>
          <PlayerCandidateList
            candidates={replaceSearchResults}
            emptyMessage={replaceSearch ? '該当する選手がいません' : '候補がありません'}
            isSelected={(id) => replaceCandidate === id}
            onSelect={onSelectCandidate}
          />
        </div>
      </td>
    </tr>
  );

  return (
    <table className="w-full table-fixed rounded-lg border border-gray-200 bg-white text-sm" onClick={(e) => e.stopPropagation()}>
      <thead>
        <tr className="border-b border-gray-200 bg-gray-50 text-gray-600">
          <th className="w-[42%] px-3 py-2 text-center">選手1</th>
          <th className="w-8 px-1 py-2" />
          <th className="w-[42%] px-3 py-2 text-center">選手2</th>
          <th className="px-2 py-2" />
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-200">
      {matches.flatMap((match) => {
        const pairing = pairingEdits.get(match.id);
        if (!pairing) return [];
        const isDeleted = deletedIds.has(match.id);

        if (isDeleted) {
          return [(
            <tr key={match.id} className="bg-gray-50">
              <td colSpan={3} className="px-3 py-2 text-sm text-gray-400 line-through">
                {playerName(pairing.player1Id)} vs {playerName(pairing.player2Id)}
              </td>
              <td className="px-3 py-2 text-right">
                <button type="button" onClick={() => onUndoDelete(match.id)} className="text-xs text-blue-600 hover:underline">
                  元に戻す
                </button>
              </td>
            </tr>
          )];
        }

        const rows: React.JSX.Element[] = [
          <tr key={match.id} className={renderPairActions ? 'border-b-0' : undefined}>
            <td className="overflow-hidden px-3 py-2">
              <PairingPlayerButton
                {...playerButtonProps}
                matchId={match.id}
                position="player1"
                name={playerName(pairing.player1Id)}
                showDeletedBadge={isDeletedPlayer(pairing.player1Id)}
              />
            </td>
            <td className="px-1 py-2 text-center text-xs text-gray-400">vs</td>
            <td className="overflow-hidden px-3 py-2">
              <PairingPlayerButton
                {...playerButtonProps}
                matchId={match.id}
                position="player2"
                name={playerName(pairing.player2Id)}
                showDeletedBadge={isDeletedPlayer(pairing.player2Id)}
              />
            </td>
            <td className="px-3 py-2">
              <div className="flex items-center justify-end gap-1">
                <button
                  type="button"
                  onClick={() => onStartReplace(match.id)}
                  className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-blue-500"
                  aria-label="選手変更"
                  title="選手変更"
                >
                  <EditIcon />
                </button>
                <button
                  type="button"
                  onClick={() => onDeletePair(match.id)}
                  className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500"
                  aria-label="ペアを削除"
                >
                  <CloseIcon />
                </button>
              </div>
            </td>
          </tr>,
        ];
        if (renderPairActions) {
          // 列に収めるとスマホの幅で選手名が潰れるため，操作は下の行に出す（1 組のまとまりに見えるよう間の線は消す）
          rows.push(
            <tr key={`actions-${match.id}`}>
              <td colSpan={4} className="px-3 pb-2">
                <div className="flex justify-end">{renderPairActions(match)}</div>
              </td>
            </tr>,
          );
        }
        // 選手変更の展開行
        if (replacingPlayer?.matchId === match.id && replacingPlayer.position) {
          const targetId = pairing[replacingPlayer.position === 'player1' ? 'player1Id' : 'player2Id'];
          rows.push(renderReplaceRow(`replace-${match.id}`, playerName(targetId)));
        }
        return rows;
      })}

      {newPairs.flatMap((pair, i) => {
        const newMatchId = `new-${i}`;
        const rows: React.JSX.Element[] = [
          <tr key={`new-${i}`} className="bg-green-50">
            <td className="overflow-hidden px-3 py-2">
              <PairingPlayerButton
                {...playerButtonProps}
                matchId={newMatchId}
                position="player1"
                name={playerName(pair.player1Id)}
                isNewPair
              />
            </td>
            <td className="px-1 py-2 text-center text-xs text-gray-400">vs</td>
            <td className="overflow-hidden px-3 py-2">
              <PairingPlayerButton
                {...playerButtonProps}
                matchId={newMatchId}
                position="player2"
                name={playerName(pair.player2Id)}
                isNewPair
              />
            </td>
            <td className="px-3 py-2">
              <div className="flex items-center justify-end gap-1">
                <button
                  type="button"
                  onClick={() => onStartReplace(newMatchId)}
                  className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-blue-500"
                  aria-label="選手変更"
                  title="選手変更"
                >
                  <EditIcon />
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveNewPair(i)}
                  className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500"
                  aria-label="追加を取消"
                >
                  <CloseIcon />
                </button>
              </div>
            </td>
          </tr>,
        ];

        if (replacingPlayer?.matchId === newMatchId && replacingPlayer.position) {
          const targetId = pair[replacingPlayer.position === 'player1' ? 'player1Id' : 'player2Id'];
          rows.push(renderReplaceRow(`replace-new-${i}`, playerName(targetId)));
        }

        return rows;
      })}
      </tbody>
    </table>
  );
}

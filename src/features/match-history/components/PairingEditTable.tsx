import { Button } from '@/components/ui/Button';
import { DeletedBadge } from '@/components/ui/DeletedBadge';
import { Input } from '@/components/ui/Input';
import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import { CloseIcon } from '@/components/icons/CloseIcon';
import { EditIcon } from '@/components/icons/EditIcon';

import type { MatchEditData, PairingEdit, PairingSelection, EditPlayer } from '../utils/types';

type PairingDragData = { matchId: string; position: 'player1' | 'player2' };

type PairingEditTableProps = {
  matches: MatchEditData[];
  pairingEdits: Map<string, PairingEdit>;
  deletedIds: Set<string>;
  newPairs: PairingEdit[];
  pairingSelection: PairingSelection;
  addingPair: boolean;
  addPairSelection: string[];
  addPairSearch: string;
  addPairSearchResults: EditPlayer[];
  playerName: (id: string) => string;
  isDeletedPlayer: (id: string) => boolean;
  onSelectPlayer: (matchId: string, position: 'player1' | 'player2') => void;
  onDragSwap: (srcMatchId: string, srcPos: 'player1' | 'player2', dstMatchId: string, dstPos: 'player1' | 'player2') => void;
  onDeletePair: (matchId: string) => void;
  onUndoDelete: (matchId: string) => void;
  onRemoveNewPair: (index: number) => void;
  onSelectAddPairPlayer: (playerId: string) => void;
  onStartAddingPair: () => void;
  onCancelAddingPair: () => void;
  onAddPairSearchChange: (query: string) => void;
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
  // 休み編集
  restPlayerId: string | null;
  editingRest: boolean;
  restSearch: string;
  restSearchResults: EditPlayer[];
  onStartEditingRest: () => void;
  onCancelEditingRest: () => void;
  onRestSearchChange: (query: string) => void;
  onSelectRestPlayer: (playerId: string) => void;
  onClearRest: () => void;
};

export function PairingEditTable({
  matches,
  pairingEdits,
  deletedIds,
  newPairs,
  pairingSelection,
  addingPair,
  addPairSelection,
  addPairSearch,
  addPairSearchResults,
  playerName,
  isDeletedPlayer,
  onSelectPlayer,
  onDragSwap,
  onDeletePair,
  onUndoDelete,
  onRemoveNewPair,
  onSelectAddPairPlayer,
  onStartAddingPair,
  onCancelAddingPair,
  onAddPairSearchChange,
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
  restPlayerId,
  editingRest,
  restSearch,
  restSearchResults,
  onStartEditingRest,
  onCancelEditingRest,
  onRestSearchChange,
  onSelectRestPlayer,
  onClearRest,
}: PairingEditTableProps) {
  const handleDragStart = (e: React.DragEvent, matchId: string, position: 'player1' | 'player2') => {
    const data: PairingDragData = { matchId, position };
    e.dataTransfer.setData('text/plain', JSON.stringify(data));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (e: React.DragEvent, matchId: string, position: 'player1' | 'player2') => {
    e.preventDefault();
    try {
      const raw: PairingDragData = JSON.parse(e.dataTransfer.getData('text/plain'));
      if (!raw.matchId || !raw.position) return;
      if (raw.matchId === matchId && raw.position === position) return;
      onDragSwap(raw.matchId, raw.position, matchId, position);
    } catch {
      // invalid drag data
    }
  };

  type ButtonState = {
    isPickingPosition: boolean;
    isReplacingTarget: boolean;
    isSelected: boolean;
    isSwapTarget: boolean;
    defaultBorder?: string;
  };

  const playerButtonClass = ({ isPickingPosition, isReplacingTarget, isSelected, isSwapTarget, defaultBorder = 'border-gray-300' }: ButtonState) => {
    if (isPickingPosition) {
      return 'block w-full truncate rounded-md border border-amber-400 bg-amber-50 px-3 py-1.5 text-center text-sm font-bold text-amber-700 transition-colors hover:bg-amber-100 cursor-pointer';
    }
    if (isReplacingTarget) {
      return 'block w-full truncate rounded-md border border-amber-500 bg-amber-100 px-3 py-1.5 text-center text-sm font-bold text-amber-700';
    }
    const base = 'block w-full cursor-grab truncate rounded-md border px-3 py-1.5 text-center text-sm transition-colors';
    if (isSelected) return `${base} border-blue-500 bg-blue-100 font-bold text-blue-700`;
    if (isSwapTarget) return `${base} border-blue-300 bg-white text-gray-700 hover:bg-blue-50`;
    return `${base} ${defaultBorder} bg-white text-gray-700 hover:bg-gray-50`;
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
          {replaceSearchResults.length === 0 ? (
            <p className="text-xs text-gray-400">
              {replaceSearch ? '該当する選手がいません' : '候補がありません'}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {replaceSearchResults.slice(0, 20).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectCandidate(p.id)}
                  className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
                    replaceCandidate === p.id
                      ? 'border-blue-500 bg-blue-100 font-bold text-blue-700'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </td>
    </tr>
  );

  return (
    <>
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

          const isP1Selected = pairingSelection?.matchId === match.id && pairingSelection?.position === 'player1';
          const isP2Selected = pairingSelection?.matchId === match.id && pairingSelection?.position === 'player2';
          const isSwapTarget = pairingSelection !== null && !isP1Selected && !isP2Selected;

          // 選手変更モード: position 未選択（カード選択待ち）
          const isReplacing = replacingPlayer?.matchId === match.id;
          const isPickingPosition = isReplacing && !replacingPlayer?.position;
          const isP1ReplacingTarget = replacingPlayer?.matchId === match.id && replacingPlayer?.position === 'player1';
          const isP2ReplacingTarget = replacingPlayer?.matchId === match.id && replacingPlayer?.position === 'player2';

          const handleP1Click = isPickingPosition
            ? () => onSelectReplacePosition(match.id, 'player1')
            : () => onSelectPlayer(match.id, 'player1');

          const handleP2Click = isPickingPosition
            ? () => onSelectReplacePosition(match.id, 'player2')
            : () => onSelectPlayer(match.id, 'player2');

          const p1Class = playerButtonClass({ isPickingPosition, isReplacingTarget: isP1ReplacingTarget, isSelected: isP1Selected, isSwapTarget });
          const p2Class = playerButtonClass({ isPickingPosition, isReplacingTarget: isP2ReplacingTarget, isSelected: isP2Selected, isSwapTarget });

          const rows: React.JSX.Element[] = [
            <tr key={match.id}>
              <td className="overflow-hidden px-3 py-2">
                <button
                  type="button"
                  draggable={!isPickingPosition}
                  onDragStart={isPickingPosition ? undefined : (e) => handleDragStart(e, match.id, 'player1')}
                  onDragOver={isPickingPosition ? undefined : handleDragOver}
                  onDrop={isPickingPosition ? undefined : (e) => handleDrop(e, match.id, 'player1')}
                  className={p1Class}
                  onClick={handleP1Click}
                >
                  {playerName(pairing.player1Id)}
                  {isDeletedPlayer(pairing.player1Id) && <DeletedBadge />}
                </button>
              </td>
              <td className="px-1 py-2 text-center text-xs text-gray-400">vs</td>
              <td className="overflow-hidden px-3 py-2">
                <button
                  type="button"
                  draggable={!isPickingPosition}
                  onDragStart={isPickingPosition ? undefined : (e) => handleDragStart(e, match.id, 'player2')}
                  onDragOver={isPickingPosition ? undefined : handleDragOver}
                  onDrop={isPickingPosition ? undefined : (e) => handleDrop(e, match.id, 'player2')}
                  className={p2Class}
                  onClick={handleP2Click}
                >
                  {playerName(pairing.player2Id)}
                  {isDeletedPlayer(pairing.player2Id) && <DeletedBadge />}
                </button>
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
          // 選手変更の展開行
          if (replacingPlayer?.matchId === match.id && replacingPlayer.position) {
            const targetId = pairing[replacingPlayer.position === 'player1' ? 'player1Id' : 'player2Id'];
            rows.push(renderReplaceRow(`replace-${match.id}`, playerName(targetId)));
          }
          return rows;
        })}

        {newPairs.flatMap((pair, i) => {
          const newMatchId = `new-${i}`;
          const isReplacing = replacingPlayer?.matchId === newMatchId;
          const isPickingPosition = isReplacing && !replacingPlayer?.position;
          const isP1Target = replacingPlayer?.matchId === newMatchId && replacingPlayer?.position === 'player1';
          const isP2Target = replacingPlayer?.matchId === newMatchId && replacingPlayer?.position === 'player2';

          const isNewP1Selected = pairingSelection?.matchId === newMatchId && pairingSelection?.position === 'player1';
          const isNewP2Selected = pairingSelection?.matchId === newMatchId && pairingSelection?.position === 'player2';
          const isNewSwapTarget = pairingSelection !== null && !isNewP1Selected && !isNewP2Selected;

          const newP1Class = playerButtonClass({ isPickingPosition, isReplacingTarget: isP1Target, isSelected: isNewP1Selected, isSwapTarget: isNewSwapTarget, defaultBorder: 'border-green-300' });
          const newP2Class = playerButtonClass({ isPickingPosition, isReplacingTarget: isP2Target, isSelected: isNewP2Selected, isSwapTarget: isNewSwapTarget, defaultBorder: 'border-green-300' });

          const handleNewP1Click = isPickingPosition
            ? () => onSelectReplacePosition(newMatchId, 'player1')
            : () => onSelectPlayer(newMatchId, 'player1');

          const handleNewP2Click = isPickingPosition
            ? () => onSelectReplacePosition(newMatchId, 'player2')
            : () => onSelectPlayer(newMatchId, 'player2');

          const rows: React.JSX.Element[] = [
            <tr key={`new-${i}`} className="bg-green-50">
              <td className="overflow-hidden px-3 py-2">
                <button
                  type="button"
                  draggable={!isPickingPosition}
                  onDragStart={isPickingPosition ? undefined : (e) => handleDragStart(e, newMatchId, 'player1')}
                  onDragOver={isPickingPosition ? undefined : handleDragOver}
                  onDrop={isPickingPosition ? undefined : (e) => handleDrop(e, newMatchId, 'player1')}
                  className={newP1Class}
                  onClick={handleNewP1Click}
                >
                  {playerName(pair.player1Id)}
                </button>
              </td>
              <td className="px-1 py-2 text-center text-xs text-gray-400">vs</td>
              <td className="overflow-hidden px-3 py-2">
                <button
                  type="button"
                  draggable={!isPickingPosition}
                  onDragStart={isPickingPosition ? undefined : (e) => handleDragStart(e, newMatchId, 'player2')}
                  onDragOver={isPickingPosition ? undefined : handleDragOver}
                  onDrop={isPickingPosition ? undefined : (e) => handleDrop(e, newMatchId, 'player2')}
                  className={newP2Class}
                  onClick={handleNewP2Click}
                >
                  {playerName(pair.player2Id)}
                </button>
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

          if (isReplacing && replacingPlayer.position) {
            const targetId = pair[replacingPlayer.position === 'player1' ? 'player1Id' : 'player2Id'];
            rows.push(renderReplaceRow(`replace-new-${i}`, playerName(targetId)));
          }

          return rows;
        })}
        </tbody>
      </table>

      {addingPair ? (
        <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <div className="mb-2 flex items-center gap-2">
            <Input
              value={addPairSearch}
              onChange={(e) => onAddPairSearchChange(e.target.value)}
              className="w-48"
              placeholder={PLAYER_SEARCH_PLACEHOLDER}
              autoFocus
            />
            <span className="text-sm font-medium text-gray-700">
              選手を2名選択{addPairSelection.length > 0 && `（${addPairSelection.length}/2）`}
            </span>
            <button type="button" onClick={onCancelAddingPair} className="text-xs text-gray-500 hover:underline">
              キャンセル
            </button>
          </div>
          {addPairSearchResults.length === 0 ? (
            <p className="text-xs text-gray-400">
              {addPairSearch ? '該当する選手がいません' : '追加可能な選手がいません'}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {addPairSearchResults.slice(0, 20).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectAddPairPlayer(p.id)}
                  className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
                    addPairSelection.includes(p.id)
                      ? 'border-blue-500 bg-blue-100 font-bold text-blue-700'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3">
          <Button variant="secondary" onClick={onStartAddingPair}>
            ペアを追加
          </Button>
        </div>
      )}

      {/* 休み選手の編集 */}
      {editingRest ? (
        <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <div className="mb-2 flex items-center gap-2">
            <Input
              value={restSearch}
              onChange={(e) => onRestSearchChange(e.target.value)}
              className="w-48"
              placeholder={PLAYER_SEARCH_PLACEHOLDER}
              autoFocus
            />
            <span className="text-sm font-medium text-gray-700">休みにする選手を選択</span>
            <button type="button" onClick={onCancelEditingRest} className="text-xs text-gray-500 hover:underline">
              キャンセル
            </button>
          </div>
          {restSearchResults.length === 0 ? (
            <p className="text-xs text-gray-400">
              {restSearch ? '該当する選手がいません' : '休みにできる選手がいません'}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {restSearchResults.slice(0, 20).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectRestPlayer(p.id)}
                  className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
                    restPlayerId === p.id
                      ? 'border-blue-500 bg-blue-100 font-bold text-blue-700'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-2 text-sm text-gray-600">
          {restPlayerId ? (
            <>
              <span>
                休み: <span className="font-medium text-gray-800">{playerName(restPlayerId)}</span>
                {isDeletedPlayer(restPlayerId) && <DeletedBadge />}
              </span>
              <button type="button" onClick={onStartEditingRest} className="text-xs text-blue-600 hover:underline">
                変更
              </button>
              <button type="button" onClick={onClearRest} className="text-xs text-red-600 hover:underline">
                解除
              </button>
            </>
          ) : (
            <button type="button" onClick={onStartEditingRest} className="text-xs text-blue-600 hover:underline">
              休みを設定
            </button>
          )}
        </div>
      )}
    </>
  );
}

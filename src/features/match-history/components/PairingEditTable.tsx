import { Button } from '@/components/ui/Button';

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
  availablePlayers: EditPlayer[];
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
};

export function PairingEditTable({
  matches,
  pairingEdits,
  deletedIds,
  newPairs,
  pairingSelection,
  addingPair,
  addPairSelection,
  availablePlayers,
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

  const playerButtonClass = (isSelected: boolean, isSwapTarget: boolean) =>
    `block w-full cursor-grab truncate rounded-md border px-3 py-1.5 text-sm transition-colors ${
      isSelected
        ? 'border-blue-500 bg-blue-100 font-bold text-blue-700'
        : isSwapTarget
          ? 'border-blue-300 bg-white text-gray-700 hover:bg-blue-50'
          : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
    }`;

  const removeIcon = (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
    </svg>
  );

  return (
    <>
      <table className="w-full table-fixed rounded-lg border border-gray-200 bg-white text-sm">
        <colgroup>
          <col className="w-[11rem]" />
          <col className="w-8" />
          <col className="w-[11rem]" />
          <col />
        </colgroup>
        <thead>
          <tr className="border-b bg-gray-50 text-gray-600">
            <th className="px-3 py-2 text-center">選手1</th>
            <th className="px-1 py-2" />
            <th className="px-3 py-2 text-center">選手2</th>
            <th className="px-3 py-2 text-center">操作</th>
          </tr>
        </thead>
        <tbody className="divide-y">
        {matches.map((match) => {
          const pairing = pairingEdits.get(match.id);
          if (!pairing) return null;
          const isDeleted = deletedIds.has(match.id);

          if (isDeleted) {
            return (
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
            );
          }

          const isP1Selected = pairingSelection?.matchId === match.id && pairingSelection?.position === 'player1';
          const isP2Selected = pairingSelection?.matchId === match.id && pairingSelection?.position === 'player2';
          const isSwapTarget = pairingSelection !== null && !isP1Selected && !isP2Selected;

          return (
            <tr key={match.id}>
              <td className="overflow-hidden px-3 py-2 text-right">
                <button
                  type="button"
                  draggable
                  onDragStart={(e) => handleDragStart(e, match.id, 'player1')}
                  onDragOver={handleDragOver}
                  onDrop={(e) => handleDrop(e, match.id, 'player1')}
                  className={playerButtonClass(isP1Selected, isSwapTarget)}
                  onClick={() => onSelectPlayer(match.id, 'player1')}
                >
                  {playerName(pairing.player1Id)}
                  {isDeletedPlayer(pairing.player1Id) && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
                </button>
              </td>
              <td className="px-1 py-2 text-center text-xs text-gray-400">vs</td>
              <td className="overflow-hidden px-3 py-2">
                <button
                  type="button"
                  draggable
                  onDragStart={(e) => handleDragStart(e, match.id, 'player2')}
                  onDragOver={handleDragOver}
                  onDrop={(e) => handleDrop(e, match.id, 'player2')}
                  className={playerButtonClass(isP2Selected, isSwapTarget)}
                  onClick={() => onSelectPlayer(match.id, 'player2')}
                >
                  {playerName(pairing.player2Id)}
                  {isDeletedPlayer(pairing.player2Id) && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
                </button>
              </td>
              <td className="px-3 py-2 text-right">
                <button
                  type="button"
                  onClick={() => onDeletePair(match.id)}
                  className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500"
                  aria-label="ペアを削除"
                >
                  {removeIcon}
                </button>
              </td>
            </tr>
          );
        })}

        {newPairs.map((pair, i) => (
          <tr key={`new-${i}`} className="bg-green-50">
            <td className="overflow-hidden px-3 py-2 text-right">
              <span className="block truncate rounded-md border border-green-300 bg-white px-3 py-1.5 text-sm">
                {playerName(pair.player1Id)}
              </span>
            </td>
            <td className="px-1 py-2 text-center text-xs text-gray-400">vs</td>
            <td className="overflow-hidden px-3 py-2">
              <span className="block truncate rounded-md border border-green-300 bg-white px-3 py-1.5 text-sm">
                {playerName(pair.player2Id)}
              </span>
            </td>
            <td className="px-3 py-2 text-right">
              <button
                type="button"
                onClick={() => onRemoveNewPair(i)}
                className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500"
                aria-label="追加を取消"
              >
                {removeIcon}
              </button>
            </td>
          </tr>
        ))}
        </tbody>
      </table>

      {addingPair ? (
        <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium text-gray-700">
              選手を2名選択してください{addPairSelection.length > 0 && `（${addPairSelection.length}/2）`}
            </span>
            <button type="button" onClick={onCancelAddingPair} className="text-xs text-gray-500 hover:underline">
              キャンセル
            </button>
          </div>
          {availablePlayers.length === 0 ? (
            <p className="text-xs text-gray-400">追加可能な選手がいません</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {availablePlayers.map((p) => (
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
    </>
  );
}

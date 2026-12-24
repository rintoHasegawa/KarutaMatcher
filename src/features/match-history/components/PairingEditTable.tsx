import { Button } from '@/components/ui/Button';
import { DeletedBadge } from '@/components/ui/DeletedBadge';
import { Input } from '@/components/ui/Input';
import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';

import type { EditPlayer } from '../utils/types';
import { PairingPairTable, type PairingPairTableProps } from './PairingPairTable';

type PairingEditTableProps = Omit<PairingPairTableProps, 'renderPairActions'> & {
  addingPair: boolean;
  addPairSelection: string[];
  addPairSearch: string;
  addPairSearchResults: EditPlayer[];
  onSelectAddPairPlayer: (playerId: string) => void;
  onStartAddingPair: () => void;
  onCancelAddingPair: () => void;
  onAddPairSearchChange: (query: string) => void;
  /** 団体戦のペアも含めて，試合に保存済みのペアが 1 組も無いか（編集中にほかの人が全部削除した） */
  isMatchEmpty?: boolean;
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

/** 組み合わせの編集（ペアの表・ペアの追加・休み）．団体戦のペアは団体戦の欄に出すため，matches には個人戦のペアだけを渡す */
export function PairingEditTable({
  addingPair,
  addPairSelection,
  addPairSearch,
  addPairSearchResults,
  onSelectAddPairPlayer,
  onStartAddingPair,
  onCancelAddingPair,
  onAddPairSearchChange,
  isMatchEmpty = false,
  restPlayerId,
  editingRest,
  restSearch,
  restSearchResults,
  onStartEditingRest,
  onCancelEditingRest,
  onRestSearchChange,
  onSelectRestPlayer,
  onClearRest,
  ...tableProps
}: PairingEditTableProps) {
  const { matches, newPairs, playerName, isDeletedPlayer } = tableProps;
  const hasRows = matches.length > 0 || newPairs.length > 0;

  return (
    <>
      {hasRows ? (
        <PairingPairTable {...tableProps} />
      ) : (
        <p className="text-xs text-gray-500">
          {isMatchEmpty ? TEAM_MATCH_MESSAGES.allPairsDeleted : TEAM_MATCH_MESSAGES.noIndividualPairs}
        </p>
      )}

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
            <p className="text-xs text-gray-500">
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
            <p className="text-xs text-gray-500">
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
              <button type="button" onClick={onClearRest} className="text-xs text-red-700 hover:underline">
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

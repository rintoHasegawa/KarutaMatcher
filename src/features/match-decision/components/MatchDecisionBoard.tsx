'use client';

import { Button } from '@/components/ui/Button';

import type { SortField } from '@/constants/sort';

import type { MatchPlayer, MatchRecord } from '../utils/types';
import { useMatchDecision } from '../hooks/use-match-decision';

import { ParticipantSelector } from './ParticipantSelector';
import { FixedPairEditor } from './FixedPairEditor';
import { ReferencePeriodSelector } from './ReferencePeriodSelector';
import { RestPlayerSelector } from './RestPlayerSelector';
import { SearchTimeSelector } from './SearchTimeSelector';
import { MatchProposalView } from './MatchProposalView';

type MatchDecisionBoardProps = {
  players: MatchPlayer[];
  history: MatchRecord[];
  sortOrder?: SortField[];
  onSaved: () => void;
};

/** 対戦決定画面のメインコンポーネント */
export function MatchDecisionBoard({
  players,
  history,
  sortOrder,
  onSaved,
}: MatchDecisionBoardProps) {
  const {
    selectedIds,
    selectedPlayers,
    fixedPairs,
    restPlayer,
    referencePeriod,
    searchTimeLimit,
    proposal,
    saving,
    error,
    isOdd,
    needsRestPlayer,
    togglePlayer,
    selectAll,
    deselectAll,
    addFixedPair,
    removeFixedPair,
    setRestPlayer,
    setReferencePeriod,
    setSearchTimeLimit,
    decideMatches,
    swapPlayers,
    saveMatches,
  } = useMatchDecision(players, history);

  const fixedPlayerIds = new Set(
    fixedPairs.flatMap((fp) => [fp.player1Id, fp.player2Id]),
  );

  const canDecide =
    selectedPlayers.length >= 2 && (!isOdd || restPlayer !== null);

  const handleSave = async () => {
    const success = await saveMatches();
    if (success) {
      onSaved();
    }
  };

  return (
    <div className="space-y-6">
      {/* 参加者選択 */}
      <section>
        <h2 className="mb-2 text-base font-semibold text-gray-800">
          1. 参加者を選択
        </h2>
        <ParticipantSelector
          players={players}
          selectedIds={selectedIds}
          sortOrder={sortOrder}
          onToggle={togglePlayer}
          onSelectAll={selectAll}
          onDeselectAll={deselectAll}
        />
      </section>

      {selectedPlayers.length >= 2 && (
        <>
          {/* 参照期間設定 */}
          <section>
            <h2 className="mb-2 text-base font-semibold text-gray-800">
              2. 設定
            </h2>
            <div className="space-y-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
              <ReferencePeriodSelector
                value={referencePeriod}
                onChange={setReferencePeriod}
              />
              <SearchTimeSelector
                value={searchTimeLimit}
                onChange={setSearchTimeLimit}
              />
            </div>
          </section>

          {/* 奇数人数時の休み選手選択 */}
          {isOdd && (
            <section>
              <RestPlayerSelector
                participants={selectedPlayers}
                restPlayer={restPlayer}
                fixedPlayerIds={fixedPlayerIds}
                onChange={setRestPlayer}
              />
            </section>
          )}

          {/* 固定ペア指定 */}
          <section>
            <h2 className="mb-2 text-base font-semibold text-gray-800">
              3. 固定ペア（任意）
            </h2>
            <FixedPairEditor
              participants={selectedPlayers}
              fixedPairs={fixedPairs}
              restPlayerId={restPlayer?.id ?? null}
              onAdd={addFixedPair}
              onRemove={removeFixedPair}
            />
          </section>

          {/* 対戦決定ボタン */}
          <div className="flex items-center gap-3">
            <Button
              onClick={decideMatches}
              disabled={!canDecide}
            >
              対戦を決める
            </Button>
            {needsRestPlayer && (
              <span className="text-sm text-amber-600">
                休み選手を選択してください
              </span>
            )}
          </div>
        </>
      )}

      {/* エラー表示 */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* 対戦案表示 */}
      {proposal && (
        <section>
          <h2 className="mb-2 text-base font-semibold text-gray-800">
            4. 対戦案
          </h2>
          <MatchProposalView
            proposal={proposal}
            onSwap={swapPlayers}
          />

          <div className="mt-4 flex gap-3">
            <Button onClick={decideMatches} variant="secondary">
              再度自動決定
            </Button>
            <Button
              onClick={handleSave}
              disabled={saving}
            >
              {saving ? '保存中...' : '確定・保存'}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

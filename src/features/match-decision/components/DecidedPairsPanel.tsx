'use client';

import { Button } from '@/components/ui/Button';
import { RankBadge } from '@/components/ui/RankBadge';

import type { MatchPair, MatchPlayer, ReferencePeriod } from '../utils/types';
import type { PlayerSelection } from '../hooks/use-match-decision';
import { ReferencePeriodSelector } from './ReferencePeriodSelector';
import { SearchTimeSelector } from './SearchTimeSelector';
import { MatchProposalView } from './MatchProposalView';

type DecidedPairsPanelProps = {
  decidedPairs: MatchPair[];
  lockedIndices: Set<number>;
  selection: PlayerSelection | null;
  restPlayer: MatchPlayer | null;
  referencePeriod: ReferencePeriod;
  searchTimeLimit: number;
  unmatchedCount: number;
  reshuffleCount: number;
  needsRestPlayer: boolean;
  saving: boolean;
  error: string | null;
  onSetReferencePeriod: (p: ReferencePeriod) => void;
  onSetSearchTimeLimit: (ms: number) => void;
  onDecide: () => void;
  onSelectPairPlayer: (pairIndex: number, position: 'player1' | 'player2', playerId: string) => void;
  onSwap: (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => void;
  onRemovePair: (index: number) => void;
  onToggleLock: (index: number) => void;
  onReplaceFromSidebar: (pairIndex: number, position: 'player1' | 'player2', unmatchedPlayerId: string) => void;
  onSave: () => void;
};

export function DecidedPairsPanel({
  decidedPairs,
  lockedIndices,
  selection,
  restPlayer,
  referencePeriod,
  searchTimeLimit,
  unmatchedCount,
  reshuffleCount,
  needsRestPlayer,
  saving,
  error,
  onSetReferencePeriod,
  onSetSearchTimeLimit,
  onDecide,
  onSelectPairPlayer,
  onSwap,
  onRemovePair,
  onToggleLock,
  onReplaceFromSidebar,
  onSave,
}: DecidedPairsPanelProps) {
  const canDecide = reshuffleCount >= 2 && !needsRestPlayer && (reshuffleCount >= 4 || unmatchedCount > 0);

  return (
    <div className="space-y-4">
      <section>
        <h2 className="mb-2 text-sm font-semibold text-gray-800">設定</h2>
        <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <ReferencePeriodSelector
            value={referencePeriod}
            onChange={onSetReferencePeriod}
          />
          <SearchTimeSelector
            value={searchTimeLimit}
            onChange={onSetSearchTimeLimit}
          />
        </div>
      </section>

      <div className="flex items-center gap-3">
        <Button onClick={onDecide} disabled={!canDecide}>
          対戦を決める
        </Button>
        {unmatchedCount > 0 && (
          <span className="text-xs text-gray-500">
            残り {unmatchedCount} 名
          </span>
        )}
        {needsRestPlayer && unmatchedCount > 0 && (
          <span className="text-xs text-amber-600">
            休み選手を選択してください
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {decidedPairs.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-gray-800">
            対戦ペア（{decidedPairs.length}組）
          </h2>

          <MatchProposalView
            pairs={decidedPairs}
            selection={selection}
            onSelectPairPlayer={onSelectPairPlayer}
            onSwap={onSwap}
            onRemovePair={onRemovePair}
            onReplaceFromSidebar={onReplaceFromSidebar}
            lockedIndices={lockedIndices}
            onToggleLock={onToggleLock}
          />

          {restPlayer && (
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
              休み: {restPlayer.name}（<RankBadge rank={restPlayer.rank} />）
            </div>
          )}

          <div className="mt-4">
            <Button onClick={onSave} disabled={saving || unmatchedCount > 0}>
              {saving ? '保存中...' : '確定・保存'}
            </Button>
            {unmatchedCount > 0 && (
              <span className="ml-3 text-xs text-amber-600">
                未対戦の選手が {unmatchedCount} 名います
              </span>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

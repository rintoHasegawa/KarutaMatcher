'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

import type { MatchPair, MatchPlayer, MatchPreference, PreferenceMap, ReferencePeriod } from '../utils/types';
import type { PlayerSelection } from '../hooks/use-match-decision';
import { ReferencePeriodSelector } from './ReferencePeriodSelector';
import { SearchTimeSelector } from './SearchTimeSelector';
import { MatchProposalView } from './MatchProposalView';
import { RestPlayerLane } from './RestPlayerLane';

type DecidedPairsPanelProps = {
  decidedPairs: MatchPair[];
  lockedIndices: Set<number>;
  selection: PlayerSelection | null;
  restPlayer: MatchPlayer | null;
  restLocked: boolean;
  isOdd: boolean;
  referencePeriod: ReferencePeriod;
  searchTimeLimit: number;
  unmatchedCount: number;
  reshuffleCount: number;
  saving: boolean;
  error: string | null;
  onSetReferencePeriod: (p: ReferencePeriod) => void;
  onSetSearchTimeLimit: (ms: number) => void;
  onDecide: () => void;
  onSelectPairPlayer: (pairIndex: number, position: 'player1' | 'player2', playerId: string) => void;
  onSwap: (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => void;
  onSwapWithRest: (pairIndex: number, position: 'player1' | 'player2') => void;
  onRemovePair: (index: number) => void;
  onClearAllPairs: () => void;
  onToggleLock: (index: number) => void;
  onReplaceFromSidebar: (pairIndex: number, position: 'player1' | 'player2', unmatchedPlayerId: string) => void;
  onReplaceRestFromSidebar: (sidebarPlayerId: string) => void;
  onSetRestPlayer: (player: MatchPlayer | null) => void;
  onToggleRestLock: () => void;
  onSelectRestPlayer: () => void;
  onSave: () => void;
  preferences?: PreferenceMap;
  onSetPreference?: (playerId: string, preference: MatchPreference | null) => void;
  /** 今日の日付．未確定（null．サーバー描画中）の間は日付・試合番号を出さない */
  today?: string | null;
  nextMatchNo?: number | null;
  /** 次の試合番号の取得失敗メッセージ（保存エラーの `error` とは別に表示する） */
  matchNoError?: string | null;
};

export function DecidedPairsPanel({
  decidedPairs,
  lockedIndices,
  selection,
  restPlayer,
  restLocked,
  isOdd,
  referencePeriod,
  searchTimeLimit,
  unmatchedCount,
  reshuffleCount,
  saving,
  error,
  onSetReferencePeriod,
  onSetSearchTimeLimit,
  onDecide,
  onSelectPairPlayer,
  onSwap,
  onSwapWithRest,
  onRemovePair,
  onClearAllPairs,
  onToggleLock,
  onReplaceFromSidebar,
  onReplaceRestFromSidebar,
  onSetRestPlayer,
  onToggleRestLock,
  onSelectRestPlayer,
  onSave,
  preferences,
  onSetPreference,
  today,
  nextMatchNo,
  matchNoError,
}: DecidedPairsPanelProps) {
  const canDecide = reshuffleCount >= 2 && (reshuffleCount >= 4 || unmatchedCount > 0);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  return (
    <div className="space-y-4">
      {today && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2">
          <span className="text-base font-bold text-blue-800">{today}</span>
          {nextMatchNo != null && (
            <span className="ml-2 text-base font-bold text-blue-800">第{nextMatchNo}試合</span>
          )}
          {matchNoError && <p role="alert" className="mt-1 text-sm text-red-600">{matchNoError}</p>}
        </div>
      )}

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
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      <RestPlayerLane
        restPlayer={restPlayer}
        restLocked={restLocked}
        isOdd={isOdd}
        selection={selection}
        onSetRestPlayer={onSetRestPlayer}
        onToggleRestLock={onToggleRestLock}
        onSelectRestPlayer={onSelectRestPlayer}
        onSwapWithRest={onSwapWithRest}
        onReplaceRestFromSidebar={onReplaceRestFromSidebar}
      />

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
            onSwapWithRest={onSwapWithRest}
            onRemovePair={onRemovePair}
            onReplaceFromSidebar={onReplaceFromSidebar}
            lockedIndices={lockedIndices}
            preferences={preferences}
            onSetPreference={onSetPreference}
            onToggleLock={onToggleLock}
          />

          <div className="mt-4 flex items-center gap-2">
            <Button onClick={() => setShowConfirm(true)} disabled={saving || unmatchedCount > 0}>
              {saving ? '保存中...' : '確定・保存'}
            </Button>
            <Button variant="danger" onClick={() => setShowClearConfirm(true)} disabled={saving}>
              全ペア解除
            </Button>
            <ConfirmDialog
              open={showConfirm}
              title="確認"
              message="対戦データを保存しますか？"
              confirmLabel="保存"
              confirmVariant="primary"
              cancelLabel="キャンセル"
              onConfirm={() => { setShowConfirm(false); onSave(); }}
              onCancel={() => setShowConfirm(false)}
            />
            <ConfirmDialog
              open={showClearConfirm}
              title="全ペア解除"
              message="すべての対戦ペアを解除しますか？この操作は元に戻せません。"
              confirmLabel="解除"
              confirmVariant="danger"
              cancelLabel="キャンセル"
              onConfirm={() => { setShowClearConfirm(false); onClearAllPairs(); }}
              onCancel={() => setShowClearConfirm(false)}
            />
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

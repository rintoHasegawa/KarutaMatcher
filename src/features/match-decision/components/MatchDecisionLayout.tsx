'use client';

import type { MatchPlayer, MatchRecord } from '../utils/types';
import { useMatchDecision } from '../hooks/use-match-decision';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

import { UnmatchedSidebar } from './UnmatchedSidebar';
import { DecidedPairsPanel } from './DecidedPairsPanel';

type MatchDecisionLayoutProps = {
  players: MatchPlayer[];
  history: MatchRecord[];
  onSaved: () => void;
};

export function MatchDecisionLayout({
  players,
  history,
  onSaved,
}: MatchDecisionLayoutProps) {
  const initialSelectedIds = new Set(players.map((p) => p.id));
  const { sortOrder } = useSortSettings();

  const {
    selectedPlayers,
    unmatchedPlayers,
    decidedPairs,
    lockedIndices,
    selection,
    restPlayer,
    referencePeriod,
    searchTimeLimit,
    saving,
    error,
    isOdd,
    needsRestPlayer,
    reshuffleCount,
    selectSidebarPlayer,
    selectPairPlayer,
    clearSelection,
    removePair,
    toggleLock,
    replaceWithUnmatched,
    setRestPlayer,
    restLocked,
    toggleRestLock,
    setReferencePeriod,
    setSearchTimeLimit,
    decideMatches,
    swapPlayers,
    saveMatches,
  } = useMatchDecision(players, history, initialSelectedIds);

  const handleSave = async () => {
    const success = await saveMatches();
    if (success) {
      onSaved();
    }
  };

  const handleBackgroundClick = () => {
    if (selection) clearSelection();
  };

  return (
    <div className="flex flex-col gap-4 lg:flex-row" onClick={handleBackgroundClick}>
      <aside className="shrink-0 lg:w-64">
        <UnmatchedSidebar
          unmatchedPlayers={unmatchedPlayers}
          selection={selection}
          restPlayer={restPlayer}
          isOdd={isOdd}
          selectedPlayers={selectedPlayers}
          onSelectPlayer={selectSidebarPlayer}
          onClearSelection={clearSelection}
          sortOrder={sortOrder}
          onSetRestPlayer={setRestPlayer}
          restLocked={restLocked}
          onToggleRestLock={toggleRestLock}
          onReplaceFromPair={replaceWithUnmatched}
        />
      </aside>

      <main className="flex-1">
        <DecidedPairsPanel
          decidedPairs={decidedPairs}
          lockedIndices={lockedIndices}
          selection={selection}
          restPlayer={restPlayer}
          referencePeriod={referencePeriod}
          searchTimeLimit={searchTimeLimit}
          unmatchedCount={unmatchedPlayers.length}
          reshuffleCount={reshuffleCount}
          needsRestPlayer={needsRestPlayer}
          saving={saving}
          error={error}
          onSetReferencePeriod={setReferencePeriod}
          onSetSearchTimeLimit={setSearchTimeLimit}
          onDecide={decideMatches}
          onSelectPairPlayer={selectPairPlayer}
          onSwap={swapPlayers}
          onRemovePair={removePair}
          onToggleLock={toggleLock}
          onReplaceFromSidebar={replaceWithUnmatched}
          onSave={handleSave}
        />
      </main>
    </div>
  );
}

'use client';

import type { MatchPlayer, MatchRecord } from '../utils/types';
import type { RestRecord } from '../utils/rest-scoring';
import { useMatchDecision } from '../hooks/use-match-decision';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

import { UnmatchedSidebar } from './UnmatchedSidebar';
import { DecidedPairsPanel } from './DecidedPairsPanel';

type MatchDecisionLayoutProps = {
  players: MatchPlayer[];
  history: MatchRecord[];
  restHistory: RestRecord[];
  onSaved: () => void;
};

export function MatchDecisionLayout({
  players,
  history,
  restHistory,
  onSaved,
}: MatchDecisionLayoutProps) {
  const initialSelectedIds = new Set(players.map((p) => p.id));
  const { sortOrder } = useSortSettings();

  const {
    unmatchedPlayers,
    decidedPairs,
    lockedIndices,
    selection,
    restPlayer,
    referencePeriod,
    searchTimeLimit,
    today,
    nextMatchNo,
    matchNoError,
    saving,
    error,
    isOdd,
    reshuffleCount,
    selectSidebarPlayer,
    selectPairPlayer,
    clearSelection,
    removePair,
    clearAllPairs,
    toggleLock,
    replaceWithUnmatched,
    setRestPlayer,
    restLocked,
    toggleRestLock,
    selectRestPlayer,
    swapWithRest,
    replaceRestFromSidebar,
    setReferencePeriod,
    setSearchTimeLimit,
    preferences,
    setPreference,
    decideMatches,
    swapPlayers,
    teamGroups,
    createTeamGroup,
    dissolveTeamGroup,
    swapPairSides,
    addPairsToTeamGroup,
    removePairFromTeamGroup,
    saveMatches,
  } = useMatchDecision(players, history, restHistory, initialSelectedIds);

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
    <>
    {selection && <div className="fixed inset-0 z-0" onClick={handleBackgroundClick} />}
    <div className="relative z-10">
    <div className="flex flex-col gap-4 lg:flex-row">
      <aside className="shrink-0 lg:w-64">
        <UnmatchedSidebar
          unmatchedPlayers={unmatchedPlayers}
          selection={selection}
          sortOrder={sortOrder}
          preferences={preferences}
          onSelectPlayer={selectSidebarPlayer}
          onSetPreference={setPreference}
          onReplaceFromPair={replaceWithUnmatched}
        />
      </aside>

      <main className="flex-1">
        <DecidedPairsPanel
          decidedPairs={decidedPairs}
          lockedIndices={lockedIndices}
          selection={selection}
          restPlayer={restPlayer}
          restLocked={restLocked}
          isOdd={isOdd}
          referencePeriod={referencePeriod}
          searchTimeLimit={searchTimeLimit}
          unmatchedCount={unmatchedPlayers.length}
          reshuffleCount={reshuffleCount}
          saving={saving}
          error={error}
          onSetReferencePeriod={setReferencePeriod}
          onSetSearchTimeLimit={setSearchTimeLimit}
          onDecide={decideMatches}
          onSelectPairPlayer={selectPairPlayer}
          onSwap={swapPlayers}
          onSwapWithRest={swapWithRest}
          onRemovePair={removePair}
          onClearAllPairs={clearAllPairs}
          onToggleLock={toggleLock}
          onReplaceFromSidebar={replaceWithUnmatched}
          onReplaceRestFromSidebar={replaceRestFromSidebar}
          onSetRestPlayer={setRestPlayer}
          onToggleRestLock={toggleRestLock}
          onSelectRestPlayer={selectRestPlayer}
          onSave={handleSave}
          preferences={preferences}
          onSetPreference={setPreference}
          today={today}
          nextMatchNo={nextMatchNo}
          matchNoError={matchNoError}
          teamGroups={teamGroups}
          onCreateTeamGroup={createTeamGroup}
          onDissolveTeamGroup={dissolveTeamGroup}
          onSwapPairSides={swapPairSides}
          onAddPairsToTeamGroup={addPairsToTeamGroup}
          onRemovePairFromTeamGroup={removePairFromTeamGroup}
        />
      </main>
    </div>
    </div>
    </>
  );
}

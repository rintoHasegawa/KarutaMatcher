'use client';

import type { AttendanceAnswer } from '@/constants/attendance';

import type { MatchRecord } from '../utils/types';
import type { RestRecord } from '../utils/rest-scoring';
import type { HistoryLoad } from '../hooks/use-decision-history';
import { useMatchDecision } from '../hooks/use-match-decision';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

import { PairLossConfirmDialog } from './PairLossConfirmDialog';
import { ParticipantPicker } from './ParticipantPicker';
import { UnmatchedSidebar } from './UnmatchedSidebar';
import { DecidedPairsPanel } from './DecidedPairsPanel';

type MatchDecisionLayoutProps = {
  history: MatchRecord[];
  restHistory: RestRecord[];
  /** 履歴の取得の状態（取得できるまで・保存後に取り直せるまで「対戦を決める」を押させない） */
  historyLoad?: HistoryLoad;
  /** 選んだ出欠の時間帯での回答（選手 ID → 回答．参加者の一覧に ○・△ の印を付ける） */
  attendanceMarks?: Map<string, AttendanceAnswer>;
};

/** 対戦を決める画面の本体（参加者・ペアはかるた会で共有する下書きから取る） */
export function MatchDecisionLayout({
  history,
  restHistory,
  historyLoad,
  attendanceMarks,
}: MatchDecisionLayoutProps) {
  const { sortOrder } = useSortSettings();

  const {
    allPlayers,
    selectedIds,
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
    hasPending,
    error,
    isOdd,
    reshuffleCount,
    selectSidebarPlayer,
    selectPairPlayer,
    clearSelection,
    setParticipant,
    addParticipants,
    clearParticipants,
    clearParticipantsConfirm,
    clearLastCommit,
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
    deciding,
    swapPlayers,
    teamGroups,
    createTeamGroup,
    dissolveTeamGroup,
    swapPairSides,
    addPairsToTeamGroup,
    removePairFromTeamGroup,
    saveMatches,
  } = useMatchDecision(history, restHistory, historyLoad);

  const removeParticipant = (playerId: string) => setParticipant(playerId, false);

  const handleBackgroundClick = () => {
    if (selection) clearSelection();
  };

  return (
    <>
    {selection && <div className="fixed inset-0 z-0" onClick={handleBackgroundClick} />}
    <div className="relative z-10">
    <div className="flex flex-col gap-4 lg:flex-row">
      <aside className="shrink-0 space-y-4 lg:w-72">
        <ParticipantPicker
          players={allPlayers}
          selectedIds={selectedIds}
          sortOrder={sortOrder}
          onSetParticipant={setParticipant}
          onAddParticipants={addParticipants}
          onClearParticipants={clearParticipants}
          attendanceMarks={attendanceMarks}
        />
        <UnmatchedSidebar
          unmatchedPlayers={unmatchedPlayers}
          participantCount={selectedIds.size}
          selection={selection}
          sortOrder={sortOrder}
          preferences={preferences}
          onSelectPlayer={selectSidebarPlayer}
          onSetPreference={setPreference}
          onReplaceFromPair={replaceWithUnmatched}
          onRemoveParticipant={removeParticipant}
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
          deciding={deciding}
          hasPending={hasPending}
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
          onSave={saveMatches}
          onOpenSaveConfirm={clearLastCommit}
          historyLoad={historyLoad}
          preferences={preferences}
          onSetPreference={setPreference}
          participantCount={selectedIds.size}
          onRemoveParticipant={removeParticipant}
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
    <PairLossConfirmDialog {...clearParticipantsConfirm} />
    </>
  );
}

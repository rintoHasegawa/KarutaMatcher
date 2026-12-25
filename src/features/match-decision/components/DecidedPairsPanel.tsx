'use client';

import { useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { recheckLocalToday } from '@/hooks/use-local-today';
import { MIN_PARTICIPANTS } from '@/constants/match';
import { MATCH_NO_MESSAGES } from '@/constants/messages';

import type { MatchPair, MatchPlayer, MatchPreference, PreferenceMap, ReferencePeriod, TeamGroup } from '../utils/types';
import { findPairIndex, pairRef, type PairRef } from '../utils/draft-actions';
import { buildPairingText } from '../utils/pairing-text';
import { individualPairIndices } from '../utils/team-pair-indices';
import { canDecideMatches } from '../hooks/match-decision-compute';
import type { HistoryLoad } from '../hooks/use-decision-history';
import type { PlayerSelection } from '../hooks/use-match-decision';
import { CopyPairingButton } from './CopyPairingButton';
import { ReferencePeriodSelector } from './ReferencePeriodSelector';
import { HistoryLoadNotice } from './HistoryLoadNotice';
import { MatchProposalView } from './MatchProposalView';
import { RestPlayerLane } from './RestPlayerLane';
import { TeamGroupPanel } from './TeamGroupPanel';
import { PairDropZone } from './PairDropZone';

type DecidedPairsPanelProps = {
  decidedPairs: MatchPair[];
  lockedIndices: Set<number>;
  selection: PlayerSelection | null;
  restPlayer: MatchPlayer | null;
  restLocked: boolean;
  isOdd: boolean;
  referencePeriod: ReferencePeriod;
  unmatchedCount: number;
  /** 未対戦の選手（表示する順．コピーする文章に書き添える） */
  unmatchedPlayers?: MatchPlayer[];
  reshuffleCount: number;
  saving: boolean;
  /** 「対戦を決める」の結果を待っているか（待つ間は決め直しも保存もさせない） */
  deciding?: boolean;
  /** まだサーバーに届いていない操作があるか（ある間は保存させない） */
  hasPending?: boolean;
  error: string | null;
  onSetReferencePeriod: (p: ReferencePeriod) => void;
  onDecide: () => void;
  onSelectPairPlayer: (pairIndex: number, position: 'player1' | 'player2', playerId: string) => void;
  onSwap: (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string, draggedPlayerId?: string) => void;
  onSwapWithRest: (
    pairIndex: number,
    position: 'player1' | 'player2',
    pairPlayerId?: string,
    draggedRestId?: string,
  ) => void;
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
  /** 参加者の人数（渡すと，足りないときに参加者を選ぶ案内を出す） */
  participantCount?: number;
  /** 対戦履歴の取得の状態（取得できるまで・保存後に取り直せるまで「対戦を決める」を押させない） */
  historyLoad?: HistoryLoad;
  /** 「確定・保存」の確認を開いたとき */
  onOpenSaveConfirm?: () => void;
  /** ペア・休みの選手を参加から外す */
  onRemoveParticipant?: (playerId: string) => void;
  /** 今日の日付．未確定（null．サーバー描画中）の間は日付・試合番号を出さない */
  today?: string | null;
  nextMatchNo?: number | null;
  /** 次の試合番号の取得失敗メッセージ（保存エラーの `error` とは別に表示する） */
  matchNoError?: string | null;
  /** ペアが 1 組以上ある団体戦（団体戦の操作を渡さないときは団体戦の欄を出さない） */
  teamGroups?: TeamGroup[];
  onCreateTeamGroup?: (pairIndices: number[], team1Name: string, team2Name: string) => void;
  onDissolveTeamGroup?: (groupId: string) => void;
  onSwapPairSides?: (pairIndex: number) => void;
  onAddPairsToTeamGroup?: (groupId: string, pairIndices: number[]) => void;
  onRemovePairFromTeamGroup?: (pairIndex: number) => void;
};

export function DecidedPairsPanel({
  decidedPairs,
  lockedIndices,
  selection,
  restPlayer,
  restLocked,
  isOdd,
  referencePeriod,
  unmatchedCount,
  unmatchedPlayers,
  reshuffleCount,
  saving,
  deciding = false,
  hasPending = false,
  error,
  onSetReferencePeriod,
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
  participantCount,
  historyLoad,
  onOpenSaveConfirm,
  onRemoveParticipant,
  today,
  nextMatchNo,
  matchNoError,
  teamGroups = [],
  onCreateTeamGroup,
  onDissolveTeamGroup,
  onSwapPairSides,
  onAddPairsToTeamGroup,
  onRemovePairFromTeamGroup,
}: DecidedPairsPanelProps) {
  // 団体戦に入れたペアは団体戦の欄にだけ出し，対戦ペアの一覧には個人戦のペアだけを出す（同じペアを 2 か所に出さない）
  const teamGroupIds = new Set(teamGroups.map((g) => g.id));
  const individualIndices = individualPairIndices(decidedPairs, teamGroupIds);
  const hasTeams = teamGroups.length > 0;
  const teamOpsAvailable =
    onCreateTeamGroup && onDissolveTeamGroup && onSwapPairSides && onAddPairsToTeamGroup && onRemovePairFromTeamGroup;
  /**
   * ペアごとドラッグしているペアの 2 人（ドラッグしていないときは null）．
   * 掴んでいる間に他の人の操作でペアが増減しても別のペアに当たらないよう，添字ではなく選手 ID で持つ
   */
  const [draggingPairRef, setDraggingPairRef] = useState<PairRef | null>(null);
  const draggingPairPosition = draggingPairRef ? findPairIndex(decidedPairs, draggingPairRef) : -1;
  const draggingPairIndex = draggingPairPosition >= 0 ? draggingPairPosition : null;
  // 保存中は団体戦を操作できないため，ペアのドラッグも出さない
  const pairDragAvailable = Boolean(teamOpsAvailable) && !saving;
  const draggingPair = draggingPairIndex !== null ? decidedPairs[draggingPairIndex] : undefined;
  const draggingFromTeam = draggingPair?.teamGroupId !== undefined && teamGroupIds.has(draggingPair.teamGroupId);
  // 落とした先でペアが別の一覧に移るとドラッグ元のカードが消えて dragend が来ないため，落とした時点でも終える
  const endPairDrag = () => setDraggingPairRef(null);

  /** 個人戦・団体戦のどちらの一覧でも同じカード・操作で出す */
  const renderPairCards = (
    indices: number[],
    options: { showLegend: boolean; renderPairActions?: (index: number) => ReactNode },
  ) => (
    <MatchProposalView
      pairs={decidedPairs}
      indices={indices}
      showLegend={options.showLegend}
      renderPairActions={options.renderPairActions}
      onPairDragStart={pairDragAvailable ? (index) => setDraggingPairRef(pairRef(decidedPairs[index])) : undefined}
      onPairDragEnd={endPairDrag}
      selection={selection}
      onSelectPairPlayer={onSelectPairPlayer}
      onSwap={onSwap}
      onSwapWithRest={onSwapWithRest}
      onRemovePair={onRemovePair}
      onReplaceFromSidebar={onReplaceFromSidebar}
      lockedIndices={lockedIndices}
      preferences={preferences}
      onSetPreference={onSetPreference}
      onRemoveParticipant={onRemoveParticipant}
      onToggleLock={onToggleLock}
    />
  );
  const canDecide = !deciding && canDecideMatches({ historyLoad, saving, reshuffleCount, unmatchedCount });
  // 結果を待つ間に保存すると，保存した試合を含まない履歴で決めた組が次の試合に入りうる
  const saveBlocked = deciding || hasPending || unmatchedCount > 0;
  const [showConfirm, setShowConfirm] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  // 日付の確定前・試合番号の取得中（日付が変わった直後・保存直後の取り直し中）は，何として保存されるかが
  // 分からないため確認の「保存」を押させない．取得失敗時は保存の時点で取り直すため押せるままにする
  const saveTargetPending = today == null || (nextMatchNo == null && !matchNoError);

  const openSaveConfirm = () => {
    // ダイアログの開閉はこのパネルの中だけの再描画で，日付を持つフック側は再描画されない．
    // 一定間隔の取り直しを待たずに，開いた時点の日付をダイアログとバナーに出す
    recheckLocalToday();
    onOpenSaveConfirm?.();
    setShowConfirm(true);
  };

  return (
    <div className="space-y-4">
      {today && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2">
          <span className="text-base font-bold text-blue-800">{today}</span>
          {nextMatchNo != null && (
            <span className="ml-2 text-base font-bold text-blue-800">第{nextMatchNo}試合</span>
          )}
          {matchNoError && (
            <p role="alert" className="mt-1 text-sm text-red-700">
              {MATCH_NO_MESSAGES.fetchFailedAssignOnSave}
            </p>
          )}
        </div>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold text-gray-800">設定</h2>
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
          <ReferencePeriodSelector
            value={referencePeriod}
            onChange={onSetReferencePeriod}
          />
        </div>
      </section>

      {historyLoad && <HistoryLoadNotice {...historyLoad} />}

      <div className="flex items-center gap-3">
        <Button onClick={onDecide} disabled={!canDecide} aria-busy={deciding} className="relative">
          {deciding ? (
            <>
              {/* 待つ間もボタンの幅が変わらないよう，元の文字は見えなくするだけで残す */}
              <span className="invisible" aria-hidden>
                対戦を決める
              </span>
              <span className="absolute inset-0 flex items-center justify-center">決定中...</span>
            </>
          ) : (
            '対戦を決める'
          )}
        </Button>
        {participantCount !== undefined && participantCount < MIN_PARTICIPANTS && (
          <span className="text-sm text-amber-700">参加者を {MIN_PARTICIPANTS} 人以上選んでください</span>
        )}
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
        onRemoveParticipant={onRemoveParticipant}
      />

      {decidedPairs.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-gray-800">
            対戦ペア（{decidedPairs.length}組）
          </h2>

          {/* 団体戦のペアをここに落とすと団体戦から外れて個人戦に戻る */}
          <PairDropZone
            enabled={pairDragAvailable && draggingFromTeam}
            onDropPair={() => {
              endPairDrag();
              if (draggingPairIndex !== null) onRemovePairFromTeamGroup?.(draggingPairIndex);
            }}
            className="-m-1.5 rounded-lg border-2 p-1"
            idleClassName="border-transparent"
            activeClassName="border-dashed border-gray-400 bg-gray-50"
            overClassName="border-dashed border-green-500 bg-green-50"
          >
            {hasTeams && (
              <h3 className="mb-2 text-sm font-semibold text-gray-800">個人戦（{individualIndices.length}組）</h3>
            )}
            {individualIndices.length > 0
              ? renderPairCards(individualIndices, { showLegend: true })
              : <p className="text-xs text-gray-500">個人戦のペアはありません（すべて団体戦に入っています）</p>}
          </PairDropZone>

          {teamOpsAvailable && (
            <div className="mt-4">
              <TeamGroupPanel
                pairs={decidedPairs}
                teamGroups={teamGroups}
                disabled={saving}
                onCreate={onCreateTeamGroup}
                onDissolve={onDissolveTeamGroup}
                onSwapSides={onSwapPairSides}
                onAddPairs={onAddPairsToTeamGroup}
                onRemovePair={onRemovePairFromTeamGroup}
                draggingPairIndex={pairDragAvailable ? draggingPairIndex : null}
                onPairDropped={endPairDrag}
                renderPairs={(indices, renderPairActions) =>
                  renderPairCards(indices, { showLegend: false, renderPairActions })
                }
              />
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button onClick={openSaveConfirm} disabled={saving || saveBlocked}>
              {saving ? '保存中...' : '確定・保存'}
            </Button>
            <Button variant="danger" onClick={() => setShowClearConfirm(true)} disabled={saving}>
              全ペア解除
            </Button>
            {/* 結果の文字が出入りしてもほかのボタンの位置が動かないよう，ボタンの最後に置く（押し間違いを防ぐ） */}
            <CopyPairingButton
              text={buildPairingText({
                date: today ?? null,
                matchNo: nextMatchNo ?? null,
                pairs: decidedPairs,
                teamGroups,
                restPlayer,
                unmatchedPlayers,
              })}
            />
            <ConfirmDialog
              open={showConfirm}
              title="確認"
              message={
                <SaveConfirmMessage today={today ?? null} nextMatchNo={nextMatchNo ?? null} matchNoError={matchNoError ?? null} />
              }
              confirmLabel="保存"
              confirmVariant="primary"
              cancelLabel="キャンセル"
              confirmDisabled={saveTargetPending || saveBlocked}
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
              <span className="ml-3 text-xs text-amber-700">
                未対戦の選手が {unmatchedCount} 名います
              </span>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * 保存の確認ダイアログの本文（保存先の日付と試合番号）．
 * 日付・試合番号は親から渡る最新の値で描画し直すため，開いたまま日付が変わると自動で新しい日付・番号になる
 */
function SaveConfirmMessage({
  today,
  nextMatchNo,
  matchNoError,
}: {
  today: string | null;
  nextMatchNo: number | null;
  matchNoError: string | null;
}) {
  if (today == null) {
    return <>日付を確認しています…</>;
  }
  if (nextMatchNo != null) {
    return (
      <>
        <span className="font-bold text-gray-900">{today} 第{nextMatchNo}試合</span>
        として対戦データを保存しますか？
      </>
    );
  }
  if (matchNoError) {
    // 番号は保存の時点で取り直して割り当てるため，日付だけ示して保存はできるようにする
    return (
      <>
        <span className="font-bold text-gray-900">{today}</span>
        の対戦として保存しますか？
        <span role="alert" className="mt-1 block text-red-700">
          {MATCH_NO_MESSAGES.fetchFailedAssignOnSave}
        </span>
      </>
    );
  }
  return (
    <>
      <span className="font-bold text-gray-900">{today}</span>
      の対戦として保存します（試合番号を取得中…）
    </>
  );
}

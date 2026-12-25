'use client';

import { use, useState } from 'react';
import { useRouter } from 'next/navigation';

import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { SharedFieldStatus } from '@/components/ui/SharedFieldStatus';
import { PairDropZone } from '@/components/team-match/PairDropZone';
import { useOrgId } from '@/contexts/org-context';
import { useMatchEdit } from '@/features/match-history/hooks/use-match-edit';
import { useTeamMatchEdit } from '@/features/match-history/hooks/use-team-match-edit';
import { removePairFromTeam } from '@/features/match-history/utils/team-match-input';
import { TeamMatchEditPanel } from '@/features/match-history/components/TeamMatchEditPanel';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';
import { ResultEditTable } from '@/features/match-history/components/ResultEditTable';
import { PairingEditTable } from '@/features/match-history/components/PairingEditTable';
import { PairingPairTable } from '@/features/match-history/components/PairingPairTable';
import { isIndividualPair } from '@/utils/team-match';

type Params = {
  date: string;
  matchNo: string;
};

export default function MatchEditPage({ params }: { params: Promise<Params> }) {
  const { date, matchNo } = use(params);
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/history');

  const {
    matches,
    loading,
    saving,
    saved,
    error,
    editMode,
    hasChanges,
    hasResultChanges,
    hasPairingChanges,
    hasOwnChanges,
    notice,
    matchReplaced,
    matchReplacedMessage,
    playerName,
    isDeletedPlayer,
    edits,
    updateEdit,
    saveResults,
    resultTypingLabel,
    resultConflictLabel,
    resultCompositionHandlers,
    pairingTypingLabel,
    pairingConflictLabel,
    pairingEdits,
    deletedIds,
    newPairs,
    pairingSelection,
    addingPair,
    addPairSelection,
    addPairSearch,
    setAddPairSearch,
    addPairSearchResults,
    selectPairingPlayer,
    dragSwapPairingPlayers,
    deletePair,
    undoDeletePair,
    selectAddPairPlayer,
    startAddingPair,
    cancelAddingPair,
    removeNewPair,
    savePairing,
    switchMode,
    discardAndSwitchMode,
    discardChanges,
    deleteMatch,
    replacingPlayer,
    replaceSearch,
    replaceCandidate,
    replaceSearchResults,
    startReplacePlayer,
    selectReplacePosition,
    cancelReplacePlayer,
    setReplaceSearch,
    selectReplaceCandidate,
    confirmReplacePlayer,
    restPlayerId,
    editingRest,
    restSearch,
    setRestSearch,
    restSearchResults,
    startEditingRest,
    cancelEditingRest,
    selectRestPlayer,
    clearRest,
    reload,
  } = useMatchEdit({
    date,
    matchNo,
    sharePath: isRedirecting ? undefined : orgPath(orgId, `/history/${date}/${matchNo}/edit`),
  });

  const teamMatchEdit = useTeamMatchEdit({ date, matchNo, matches, reloadMatches: reload });
  // 団体戦に入れたペアは団体戦の欄の表にだけ出し，下の表には個人戦のペアだけを出す（同じペアを 2 か所に出さない）
  const teamMatchIds = new Set(teamMatchEdit.teamMatches.map((t) => t.id));
  const individualMatches = matches.filter((m) => isIndividualPair(m.team_match_id, teamMatchIds));
  const hasTeamPairs = individualMatches.length < matches.length;

  /** 「結果を編集」でペアごとドラッグしているペアの ID（ドロップ先の強調表示に使う．ドラッグしていないときは null） */
  const [draggingMatchId, setDraggingMatchId] = useState<string | null>(null);
  // 団体戦のボタンと同じ条件で，処理中・未保存の変更がある間はペアのドラッグもできない
  const pairDragEnabled = editMode === 'result' && !teamMatchEdit.busy && !saving && !hasChanges();
  // 落とした先でペアが別の表に移るとドラッグ元の行が消えて dragend が来ないため，落とした時点でも終える
  const endPairDrag = () => setDraggingMatchId(null);
  const teamOfMatch = (matchId: string | null) => {
    const teamId = matches.find((m) => m.id === matchId)?.team_match_id;
    return teamMatchEdit.teamMatches.find((t) => t.id === teamId);
  };
  // 団体戦が無ければ落とす先も無いため，取っ手を出さない
  const pairDrag = hasTeamPairs
    ? { disabled: !pairDragEnabled, onStart: setDraggingMatchId, onEnd: endPairDrag }
    : undefined;

  /** 団体戦のペアを個人戦の表に落としたとき，団体戦から外す */
  const dropPairToIndividuals = (matchId: string) => {
    endPairDrag();
    const team = teamOfMatch(matchId);
    if (!team) return;
    void removePairFromTeam({
      team,
      matches,
      matchId,
      onUpdate: teamMatchEdit.updateTeamMatch,
      onDissolve: teamMatchEdit.dissolveTeamMatch,
    });
  };

  const resultSharing = {
    typingLabel: resultTypingLabel,
    conflictLabel: resultConflictLabel,
    compositionHandlers: resultCompositionHandlers,
  };

  // 組み合わせの編集の状態は useMatchEdit に 1 つだけ持ち，団体戦ごと・個人戦の表に同じものを渡す
  // （表ごとに状態を分けると，団体戦と個人戦をまたぐ選手の入れ替えができなくなる）
  const pairingTableProps = {
    pairingEdits,
    deletedIds,
    pairingSelection,
    playerName,
    isDeletedPlayer,
    onSelectPlayer: selectPairingPlayer,
    onDragSwap: dragSwapPairingPlayers,
    onDeletePair: deletePair,
    onUndoDelete: undoDeletePair,
    onRemoveNewPair: removeNewPair,
    replacingPlayer,
    replaceSearch,
    replaceCandidate,
    replaceSearchResults,
    onStartReplace: startReplacePlayer,
    onCancelReplace: cancelReplacePlayer,
    onReplaceSearchChange: setReplaceSearch,
    onSelectCandidate: selectReplaceCandidate,
    onConfirmReplace: confirmReplacePlayer,
    onSelectReplacePosition: selectReplacePosition,
  };

  const [showConfirm, setShowConfirm] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [showModeChangeConfirm, setShowModeChangeConfirm] = useState(false);
  /** 「試合を削除」の確認を開いた時点の対戦の ID（確認中に別の試合へ替わったら削除しないため．閉じている間は null） */
  const [deleteConfirmIds, setDeleteConfirmIds] = useState<string[] | null>(null);
  const [pendingMode, setPendingMode] = useState<'result' | 'pairing' | null>(null);

  const handleSwitchMode = (target: 'result' | 'pairing') => {
    // ほかの人が入力途中の内容だけなら，その人の画面に残っているため尋ねない（離れるときも同じ）
    if (hasOwnChanges()) {
      setPendingMode(target);
      setShowModeChangeConfirm(true);
    } else {
      switchMode(target);
    }
  };

  const confirmModeChange = () => {
    discardAndSwitchMode(pendingMode!);
    setPendingMode(null);
    setShowModeChangeConfirm(false);
  };

  const saveAndSwitchMode = async () => {
    setShowModeChangeConfirm(false);
    // 保存に失敗した（または送信中の連打で弾かれた）場合は切り替えない（エラー表示と未保存の変更を残す）
    if (!(await handleSave())) return;
    switchMode(pendingMode!);
    setPendingMode(null);
  };

  const saveAndLeave = async () => {
    setShowLeaveConfirm(false);
    // 遷移するため成功時も保存中状態を解除しない。失敗時は遷移せずエラーを表示したまま留まる
    if (!(await handleSave({ keepSavingOnSuccess: true }))) return;
    router.push(orgPath(orgId, '/history'));
  };

  const discardAndLeave = () => {
    // 同じ画面を開いているほかの人の画面からも，自分の入力途中の内容を消す
    discardChanges();
    router.push(orgPath(orgId, '/history'));
  };

  const handleBack = () => {
    if (hasOwnChanges()) {
      setShowLeaveConfirm(true);
    } else {
      router.push(orgPath(orgId, '/history'));
    }
  };

  /** 組み合わせを保存する．ペアを全部削除した団体戦は保存で消えるため，自分が解除したものとして扱う */
  const savePairingEdits: typeof savePairing = (options) => {
    const emptiedTeamIds = teamMatchEdit.teamMatches
      .map((t) => t.id)
      .filter((id) => {
        const pairs = matches.filter((m) => m.team_match_id === id);
        return pairs.length > 0 && pairs.every((m) => deletedIds.has(m.id));
      });
    return teamMatchEdit.trackOwnDissolve(emptiedTeamIds, () => savePairing(options), (saved) => saved);
  };

  const handleSave = editMode === 'result' ? saveResults : savePairingEdits;

  if (isRedirecting) return null;

  if (loading) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  if (matchReplaced) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p
          role="alert"
          className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800"
        >
          {matchReplacedMessage}
        </p>
        <Button onClick={() => router.push(orgPath(orgId, '/history'))}>対戦履歴に戻る</Button>
      </div>
    );
  }

  const handleBackgroundClick = () => {
    if (replacingPlayer) {
      cancelReplacePlayer();
    }
    if (pairingSelection) {
      selectPairingPlayer(pairingSelection.matchId, pairingSelection.position);
    }
  };

  return (
    <div className="min-h-screen" onClick={handleBackgroundClick}>
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      {/* ヘッダー */}
      <div className="mb-6">
        <button type="button" onClick={handleBack} className="text-sm text-blue-600 hover:underline">
          &larr; 対戦履歴に戻る
        </button>
        {showLeaveConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
            <div className="w-80 rounded-lg bg-white p-6 shadow-lg">
              <h2 className="mb-2 text-lg font-bold">確認</h2>
              <p className="mb-6 text-sm text-gray-600">変更が保存されていません。</p>
              <div className="flex flex-col gap-2">
                <Button onClick={saveAndLeave} disabled={saving}>
                  保存して戻る
                </Button>
                <Button variant="danger" onClick={discardAndLeave}>
                  破棄して戻る
                </Button>
                <Button variant="secondary" onClick={() => setShowLeaveConfirm(false)}>
                  編集を続ける
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="mb-4 flex items-center gap-4">
        <h1 className="text-xl font-bold text-gray-900">
          {date} 第{matchNo}試合の編集
        </h1>
        {matches.length > 0 && (
          <Button variant="danger" onClick={() => setDeleteConfirmIds(matches.map((m) => m.id))} disabled={saving}>
            試合を削除
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={deleteConfirmIds !== null}
        title="試合を削除"
        message={`${date} 第${matchNo}試合のすべての対戦データを削除しますか？この操作は元に戻せません。`}
        confirmLabel="削除"
        confirmVariant="danger"
        cancelLabel="キャンセル"
        onConfirm={async () => {
          if (!deleteConfirmIds) return;
          setDeleteConfirmIds(null);
          // 失敗時のエラーはフック内で表示済みのため遷移しない
          if (await deleteMatch(deleteConfirmIds)) router.push(orgPath(orgId, '/history'));
        }}
        onCancel={() => setDeleteConfirmIds(null)}
      />

      {/* モード切替 */}
      {matches.length > 0 && (
        <div className="mb-4 flex items-center gap-2">
          <Button
            variant={editMode === 'result' ? 'primary' : 'secondary'}
            onClick={() => editMode !== 'result' && handleSwitchMode('result')}
          >
            結果を編集
          </Button>
          <Button
            variant={editMode === 'pairing' ? 'primary' : 'secondary'}
            onClick={() => editMode !== 'pairing' && handleSwitchMode('pairing')}
          >
            対戦を編集
          </Button>
          {editMode === 'pairing' && pairingSelection && (
            <span className="text-sm text-blue-600">入れ替え先の選手をクリックしてください</span>
          )}
        </div>
      )}

      {showModeChangeConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="w-80 rounded-lg bg-white p-6 shadow-lg">
            <h2 className="mb-2 text-lg font-bold">確認</h2>
            <p className="mb-6 text-sm text-gray-600">変更が保存されていません。</p>
            <div className="flex flex-col gap-2">
              <Button onClick={saveAndSwitchMode}>
                保存して切替
              </Button>
              <Button variant="danger" onClick={confirmModeChange}>
                破棄して切替
              </Button>
              <Button variant="secondary" onClick={() => { setShowModeChangeConfirm(false); setPendingMode(null); }}>
                編集を続ける
              </Button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800"
        >
          {notice}
        </div>
      )}

      {saved && (
        <div className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          保存しました
        </div>
      )}

      {matches.length > 0 && (
        <TeamMatchEditPanel
          matches={matches}
          teamMatches={teamMatchEdit.teamMatches}
          playerName={playerName}
          busy={teamMatchEdit.busy || saving}
          error={teamMatchEdit.error}
          onClearError={teamMatchEdit.clearError}
          ownDissolvedTeamIds={teamMatchEdit.ownDissolvedTeamIds}
          updateConflict={teamMatchEdit.updateConflict}
          // 団体戦の操作は保存後に対戦を読み直すため，未保存の結果・組み合わせの変更があると消えてしまう
          disabledReason={hasChanges() ? TEAM_MATCH_MESSAGES.unsavedChanges : null}
          onCreate={teamMatchEdit.createTeamMatch}
          onUpdate={teamMatchEdit.updateTeamMatch}
          onDissolve={teamMatchEdit.dissolveTeamMatch}
          onSwapSides={teamMatchEdit.swapSides}
          renderTeamPairs={
            editMode === 'result'
              ? (pairs, renderPairActions) => (
                  <ResultEditTable
                    matches={pairs}
                    edits={edits}
                    onUpdateEdit={updateEdit}
                    renderRowActions={renderPairActions}
                    pairDrag={pairDrag}
                    sharing={resultSharing}
                  />
                )
              : (pairs, renderPairActions) => (
                  <PairingPairTable
                    {...pairingTableProps}
                    matches={pairs}
                    newPairs={[]}
                    renderPairActions={renderPairActions}
                  />
                )
          }
          draggingMatchId={pairDragEnabled ? draggingMatchId : null}
          onPairDropped={endPairDrag}
        />
      )}

      {/* 組み合わせの編集中に，ほかの人が全ペアを削除したときは，入力と衝突の知らせを残して保存し直せるようにする */}
      {matches.length === 0 && !(editMode === 'pairing' && hasPairingChanges()) ? (
        <p className="text-sm text-gray-500">対戦データが見つかりません</p>
      ) : editMode === 'result' ? (
        <>
          {/* 団体戦のペアをここに落とすと団体戦から外れて個人戦に戻る */}
          <PairDropZone
            enabled={pairDragEnabled && teamOfMatch(draggingMatchId) !== undefined}
            onDropPair={dropPairToIndividuals}
            className="-m-1.5 rounded-lg border-2 p-1"
            idleClassName="border-transparent"
            activeClassName="border-dashed border-gray-400 bg-gray-50"
            overClassName="border-dashed border-green-500 bg-green-50"
          >
            {hasTeamPairs && (
              <h2 className="mb-2 text-sm font-semibold text-gray-800">個人戦（{individualMatches.length}組）</h2>
            )}
            {individualMatches.length > 0 ? (
              <ResultEditTable
                matches={individualMatches}
                edits={edits}
                onUpdateEdit={updateEdit}
                pairDrag={pairDrag}
                sharing={resultSharing}
              />
            ) : (
              <p className="text-xs text-gray-500">{TEAM_MATCH_MESSAGES.noIndividualPairs}</p>
            )}
          </PairDropZone>
          <div className="mt-6 flex gap-2">
            <Button onClick={() => setShowConfirm(true)} disabled={saving || !hasResultChanges()}>
              {saving ? '保存中...' : '保存'}
            </Button>
            <ConfirmDialog
              open={showConfirm}
              title="確認"
              message="変更を保存しますか？"
              confirmLabel="保存"
              confirmVariant="primary"
              cancelLabel="キャンセル"
              onConfirm={() => { setShowConfirm(false); saveResults(); }}
              onCancel={() => setShowConfirm(false)}
            />
          </div>
        </>
      ) : (
        <>
          <div className="mb-2">
            <SharedFieldStatus typing={pairingTypingLabel} conflict={pairingConflictLabel} />
          </div>
          {/* 保存前の追加・削除で組数が変わるため，「結果を編集」と違って組数は出さない */}
          {hasTeamPairs && <h2 className="mb-2 text-sm font-semibold text-gray-800">個人戦</h2>}
          <PairingEditTable
            {...pairingTableProps}
            matches={individualMatches}
            isMatchEmpty={matches.length === 0}
            newPairs={newPairs}
            addingPair={addingPair}
            addPairSelection={addPairSelection}
            addPairSearch={addPairSearch}
            addPairSearchResults={addPairSearchResults}
            onSelectAddPairPlayer={selectAddPairPlayer}
            onStartAddingPair={startAddingPair}
            onCancelAddingPair={cancelAddingPair}
            onAddPairSearchChange={setAddPairSearch}
            restPlayerId={restPlayerId}
            editingRest={editingRest}
            restSearch={restSearch}
            restSearchResults={restSearchResults}
            onStartEditingRest={startEditingRest}
            onCancelEditingRest={cancelEditingRest}
            onRestSearchChange={setRestSearch}
            onSelectRestPlayer={selectRestPlayer}
            onClearRest={clearRest}
          />
          <div className="mt-6 flex gap-2">
            <Button onClick={() => setShowConfirm(true)} disabled={saving || !hasPairingChanges()}>
              {saving ? '保存中...' : '保存'}
            </Button>
            <ConfirmDialog
              open={showConfirm}
              title="確認"
              message="対戦の変更を保存しますか？"
              confirmLabel="保存"
              confirmVariant="primary"
              cancelLabel="キャンセル"
              onConfirm={() => { setShowConfirm(false); savePairingEdits(); }}
              onCancel={() => setShowConfirm(false)}
            />
          </div>
        </>
      )}
    </div>
    </div>
  );
}

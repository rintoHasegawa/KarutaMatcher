'use client';

import { use, useState } from 'react';
import { useRouter } from 'next/navigation';

import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useOrgId } from '@/contexts/org-context';
import { useMatchEdit } from '@/features/match-history/hooks/use-match-edit';
import { useTeamMatchEdit } from '@/features/match-history/hooks/use-team-match-edit';
import { TeamMatchEditPanel } from '@/features/match-history/components/TeamMatchEditPanel';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';
import { ResultEditTable } from '@/features/match-history/components/ResultEditTable';
import { PairingEditTable } from '@/features/match-history/components/PairingEditTable';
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
    playerName,
    isDeletedPlayer,
    edits,
    updateEdit,
    saveResults,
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
  } = useMatchEdit({ date, matchNo });

  const teamMatchEdit = useTeamMatchEdit({ date, matchNo, reloadMatches: reload });
  // 結果の入力では，団体戦に入れたペアは団体戦の欄の表にだけ出し，下の表には個人戦のペアだけを出す（同じペアを 2 か所に出さない）
  const teamMatchIds = new Set(teamMatchEdit.teamMatches.map((t) => t.id));
  const individualMatches = matches.filter((m) => isIndividualPair(m.team_match_id, teamMatchIds));
  const hasTeamPairs = individualMatches.length < matches.length;

  const [showConfirm, setShowConfirm] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [showModeChangeConfirm, setShowModeChangeConfirm] = useState(false);
  const [showDeleteMatchConfirm, setShowDeleteMatchConfirm] = useState(false);
  const [pendingMode, setPendingMode] = useState<'result' | 'pairing' | null>(null);

  const handleSwitchMode = (target: 'result' | 'pairing') => {
    if (hasChanges()) {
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

  const handleBack = () => {
    if (hasChanges()) {
      setShowLeaveConfirm(true);
    } else {
      router.push(orgPath(orgId, '/history'));
    }
  };

  const handleSave = editMode === 'result' ? saveResults : savePairing;

  if (isRedirecting) return null;

  if (loading) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">読み込み中...</p>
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
                <Button variant="danger" onClick={() => router.push(orgPath(orgId, '/history'))}>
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
          <Button variant="danger" onClick={() => setShowDeleteMatchConfirm(true)} disabled={saving}>
            試合を削除
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={showDeleteMatchConfirm}
        title="試合を削除"
        message={`${date} 第${matchNo}試合のすべての対戦データを削除しますか？この操作は元に戻せません。`}
        confirmLabel="削除"
        confirmVariant="danger"
        cancelLabel="キャンセル"
        onConfirm={async () => {
          setShowDeleteMatchConfirm(false);
          // 失敗時のエラーはフック内で表示済みのため遷移しない
          if (await deleteMatch()) router.push(orgPath(orgId, '/history'));
        }}
        onCancel={() => setShowDeleteMatchConfirm(false)}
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
                  />
                )
              : undefined
          }
        />
      )}

      {matches.length === 0 ? (
        <p className="text-sm text-gray-500">対戦データが見つかりません</p>
      ) : editMode === 'result' ? (
        <>
          {hasTeamPairs && (
            <h2 className="mb-2 text-sm font-semibold text-gray-800">個人戦（{individualMatches.length}組）</h2>
          )}
          {individualMatches.length > 0 ? (
            <ResultEditTable matches={individualMatches} edits={edits} onUpdateEdit={updateEdit} />
          ) : (
            <p className="text-xs text-gray-500">個人戦のペアはありません（すべて団体戦に入っています）</p>
          )}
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
          <PairingEditTable
            matches={matches}
            pairingEdits={pairingEdits}
            deletedIds={deletedIds}
            newPairs={newPairs}
            pairingSelection={pairingSelection}
            addingPair={addingPair}
            addPairSelection={addPairSelection}
            addPairSearch={addPairSearch}
            addPairSearchResults={addPairSearchResults}
            playerName={playerName}
            isDeletedPlayer={isDeletedPlayer}
            onSelectPlayer={selectPairingPlayer}
            onDragSwap={dragSwapPairingPlayers}
            onDeletePair={deletePair}
            onUndoDelete={undoDeletePair}
            onRemoveNewPair={removeNewPair}
            onSelectAddPairPlayer={selectAddPairPlayer}
            onStartAddingPair={startAddingPair}
            onCancelAddingPair={cancelAddingPair}
            onAddPairSearchChange={setAddPairSearch}
            replacingPlayer={replacingPlayer}
            replaceSearch={replaceSearch}
            replaceCandidate={replaceCandidate}
            replaceSearchResults={replaceSearchResults}
            onStartReplace={startReplacePlayer}
            onCancelReplace={cancelReplacePlayer}
            onReplaceSearchChange={setReplaceSearch}
            onSelectCandidate={selectReplaceCandidate}
            onConfirmReplace={confirmReplacePlayer}
            onSelectReplacePosition={selectReplacePosition}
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
              onConfirm={() => { setShowConfirm(false); savePairing(); }}
              onCancel={() => setShowConfirm(false)}
            />
          </div>
        </>
      )}
    </div>
    </div>
  );
}

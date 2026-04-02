'use client';

import { use, useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

type Params = {
  date: string;
  matchNo: string;
};

type Player = {
  id: string;
  name: string;
  deleted_at: string | null;
};

type MatchRaw = {
  id: string;
  match_no: number;
  player1_id: string;
  player2_id: string;
  winner_id: string | null;
  card_diff: number | null;
  note: string;
};

type MatchData = MatchRaw & {
  player1: Player | null;
  player2: Player | null;
};

type EditState = {
  winnerId: string | null;
  cardDiff: string;
  note: string;
};

type PairingSelection = {
  matchId: string;
  position: 'player1' | 'player2';
} | null;

export default function MatchEditPage({ params }: { params: Promise<Params> }) {
  const { date, matchNo } = use(params);
  const router = useRouter();

  // ── 共通 state ──
  const [matches, setMatches] = useState<MatchData[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editMode, setEditMode] = useState<'result' | 'pairing'>('result');

  // ── 結果編集 state ──
  const [edits, setEdits] = useState<Map<string, EditState>>(new Map());
  const [initialEdits, setInitialEdits] = useState<Map<string, EditState>>(new Map());

  // ── 対戦編集 state ──
  const [pairingEdits, setPairingEdits] = useState<Map<string, { player1Id: string; player2Id: string }>>(new Map());
  const [initialPairingEdits, setInitialPairingEdits] = useState<Map<string, { player1Id: string; player2Id: string }>>(new Map());
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [newPairs, setNewPairs] = useState<{ player1Id: string; player2Id: string }[]>([]);
  const [pairingSelection, setPairingSelection] = useState<PairingSelection>(null);
  const [addingPair, setAddingPair] = useState(false);
  const [addPairSelection, setAddPairSelection] = useState<string[]>([]);

  // ── ダイアログ ──
  const [showConfirm, setShowConfirm] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [showModeChangeConfirm, setShowModeChangeConfirm] = useState(false);

  const fetchMatches = useCallback(async () => {
    setLoading(true);
    try {
      const [matchesRes, playersRes] = await Promise.all([
        fetch(`/api/matches?date_from=${date}&date_to=${date}`),
        fetch('/api/players?sort_field=name&sort_order=asc&active=all'),
      ]);
      if (!matchesRes.ok) throw new Error('対戦データの取得に失敗しました');
      if (!playersRes.ok) throw new Error('選手データの取得に失敗しました');

      const matchesRaw: MatchRaw[] = await matchesRes.json();
      const playersData: Player[] = await playersRes.json();
      setPlayers(playersData);
      const playerMap = new Map(playersData.map((p) => [p.id, p]));

      const filtered: MatchData[] = matchesRaw
        .filter((m) => m.match_no === Number(matchNo))
        .map((m) => ({
          ...m,
          player1: playerMap.get(m.player1_id) ?? null,
          player2: playerMap.get(m.player2_id) ?? null,
        }));
      setMatches(filtered);

      // 結果編集の初期状態
      const initial = new Map<string, EditState>();
      for (const m of filtered) {
        initial.set(m.id, {
          winnerId: m.winner_id,
          cardDiff: m.card_diff !== null ? String(m.card_diff) : '',
          note: m.note ?? '',
        });
      }
      setEdits(initial);
      setInitialEdits(new Map(initial));

      // 対戦編集の初期状態
      const initialPairing = new Map<string, { player1Id: string; player2Id: string }>();
      for (const m of filtered) {
        initialPairing.set(m.id, { player1Id: m.player1_id, player2Id: m.player2_id });
      }
      setPairingEdits(initialPairing);
      setInitialPairingEdits(new Map(initialPairing));
      setDeletedIds(new Set());
      setNewPairs([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'エラーが発生しました');
    } finally {
      setLoading(false);
    }
  }, [date, matchNo]);

  useEffect(() => {
    fetchMatches();
  }, [fetchMatches]);

  // ── 変更検知 ──

  const hasResultChanges = useCallback(() => {
    for (const [id, edit] of edits) {
      const initial = initialEdits.get(id);
      if (!initial) return true;
      if (edit.winnerId !== initial.winnerId || edit.cardDiff !== initial.cardDiff || edit.note !== initial.note) return true;
    }
    return false;
  }, [edits, initialEdits]);

  const hasPairingChanges = useCallback(() => {
    if (deletedIds.size > 0 || newPairs.length > 0) return true;
    for (const [id, pairing] of pairingEdits) {
      const initial = initialPairingEdits.get(id);
      if (!initial) return true;
      if (pairing.player1Id !== initial.player1Id || pairing.player2Id !== initial.player2Id) return true;
    }
    return false;
  }, [pairingEdits, initialPairingEdits, deletedIds, newPairs]);

  const hasChanges = useCallback(() => {
    return editMode === 'result' ? hasResultChanges() : hasPairingChanges();
  }, [editMode, hasResultChanges, hasPairingChanges]);

  // ── 結果編集 ──

  const updateEdit = (id: string, field: keyof EditState, value: string | null) => {
    setEdits((prev) => {
      const next = new Map(prev);
      const current = next.get(id);
      if (!current) return prev;
      next.set(id, { ...current, [field]: value });
      return next;
    });
    setSaved(false);
  };

  const handleSaveResults = async () => {
    setSaving(true);
    setError(null);
    try {
      for (const [id, edit] of edits) {
        const diff = edit.cardDiff ? parseInt(edit.cardDiff, 10) : null;
        if (edit.cardDiff && (isNaN(diff!) || diff! < 0 || diff! > 50)) {
          setError('枚数差は0〜50の整数で入力してください');
          setSaving(false);
          return;
        }

        const res = await fetch(`/api/matches/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ winner_id: edit.winnerId, card_diff: diff, note: edit.note }),
        });
        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error || '保存に失敗しました');
        }
      }
      setSaved(true);
      setInitialEdits(new Map(edits));
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  // ── 対戦編集: 選手入れ替え ──

  const swapPairingPlayers = (
    srcMatchId: string,
    srcPosition: 'player1' | 'player2',
    dstMatchId: string,
    dstPosition: 'player1' | 'player2',
  ) => {
    setPairingEdits((prev) => {
      const next = new Map(prev);
      const srcPairing = next.get(srcMatchId);
      const dstPairing = next.get(dstMatchId);
      if (!srcPairing || !dstPairing) return prev;

      const srcKey = srcPosition === 'player1' ? 'player1Id' : 'player2Id';
      const dstKey = dstPosition === 'player1' ? 'player1Id' : 'player2Id';

      const srcPlayerId = srcPairing[srcKey];
      const dstPlayerId = dstPairing[dstKey];

      if (srcMatchId === dstMatchId) {
        next.set(dstMatchId, { ...srcPairing, [srcKey]: dstPlayerId, [dstKey]: srcPlayerId });
      } else {
        next.set(srcMatchId, { ...srcPairing, [srcKey]: dstPlayerId });
        next.set(dstMatchId, { ...dstPairing, [dstKey]: srcPlayerId });
      }
      return next;
    });
    setSaved(false);
  };

  const handlePairingPlayerClick = (matchId: string, position: 'player1' | 'player2') => {
    if (!pairingSelection) {
      setPairingSelection({ matchId, position });
      return;
    }

    if (pairingSelection.matchId === matchId && pairingSelection.position === position) {
      setPairingSelection(null);
      return;
    }

    swapPairingPlayers(pairingSelection.matchId, pairingSelection.position, matchId, position);
    setPairingSelection(null);
  };

  // ── 対戦編集: ドラッグ入れ替え ──

  type PairingDragData = { matchId: string; position: 'player1' | 'player2' };

  const handlePairingDragStart = (e: React.DragEvent, matchId: string, position: 'player1' | 'player2') => {
    const data: PairingDragData = { matchId, position };
    e.dataTransfer.setData('text/plain', JSON.stringify(data));
    e.dataTransfer.effectAllowed = 'move';
    setPairingSelection(null);
  };

  const handlePairingDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handlePairingDrop = (e: React.DragEvent, matchId: string, position: 'player1' | 'player2') => {
    e.preventDefault();
    try {
      const raw: PairingDragData = JSON.parse(e.dataTransfer.getData('text/plain'));
      if (!raw.matchId || !raw.position) return;
      if (raw.matchId === matchId && raw.position === position) return;
      swapPairingPlayers(raw.matchId, raw.position, matchId, position);
    } catch {
      // invalid drag data
    }
  };

  // ── 対戦編集: ペア削除 ──

  const handleDeletePair = (matchId: string) => {
    setDeletedIds((prev) => new Set(prev).add(matchId));
    setPairingSelection(null);
    setSaved(false);
  };

  const handleUndoDelete = (matchId: string) => {
    setDeletedIds((prev) => {
      const next = new Set(prev);
      next.delete(matchId);
      return next;
    });
  };

  // ── 対戦編集: ペア追加 ──

  const usedPlayerIds = new Set<string>();
  for (const [id, pairing] of pairingEdits) {
    if (!deletedIds.has(id)) {
      usedPlayerIds.add(pairing.player1Id);
      usedPlayerIds.add(pairing.player2Id);
    }
  }
  for (const pair of newPairs) {
    usedPlayerIds.add(pair.player1Id);
    usedPlayerIds.add(pair.player2Id);
  }

  const availablePlayers = players.filter((p) => !p.deleted_at && !usedPlayerIds.has(p.id));

  const handleAddPairPlayerClick = (playerId: string) => {
    if (addPairSelection.includes(playerId)) {
      setAddPairSelection(addPairSelection.filter((id) => id !== playerId));
      return;
    }
    if (addPairSelection.length >= 2) return;

    const next = [...addPairSelection, playerId];
    if (next.length === 2) {
      setNewPairs((pairs) => [...pairs, { player1Id: next[0], player2Id: next[1] }]);
      setAddPairSelection([]);
      setAddingPair(false);
      setSaved(false);
    } else {
      setAddPairSelection(next);
    }
  };

  const handleRemoveNewPair = (index: number) => {
    setNewPairs((prev) => prev.filter((_, i) => i !== index));
  };

  // ── 対戦編集: 保存 ──

  const handleSavePairing = async () => {
    setSaving(true);
    setError(null);
    try {
      // 削除
      for (const id of deletedIds) {
        const res = await fetch(`/api/matches/${id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error || '削除に失敗しました');
        }
      }

      // 既存ペアの更新
      for (const [id, pairing] of pairingEdits) {
        if (deletedIds.has(id)) continue;
        const initial = initialPairingEdits.get(id);
        if (initial && pairing.player1Id === initial.player1Id && pairing.player2Id === initial.player2Id) continue;
        const isSwapOnly = initial
          && pairing.player1Id === initial.player2Id
          && pairing.player2Id === initial.player1Id;
        const updateBody = isSwapOnly
          ? { player1_id: pairing.player1Id, player2_id: pairing.player2Id }
          : { player1_id: pairing.player1Id, player2_id: pairing.player2Id, winner_id: null, card_diff: null, note: '' };
        const res = await fetch(`/api/matches/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updateBody),
        });
        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error || '更新に失敗しました');
        }
      }

      // 新規ペア追加
      if (newPairs.length > 0) {
        const res = await fetch('/api/matches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date,
            matchNo: Number(matchNo),
            pairs: newPairs.map((p) => ({ player1Id: p.player1Id, player2Id: p.player2Id })),
          }),
        });
        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error || '追加に失敗しました');
        }
      }

      setSaved(true);
      // データを再取得して状態をリセット
      await fetchMatches();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  // ── モード切替 ──

  const [pendingMode, setPendingMode] = useState<'result' | 'pairing' | null>(null);

  const switchMode = (target: 'result' | 'pairing') => {
    if (hasChanges()) {
      setPendingMode(target);
      setShowModeChangeConfirm(true);
    } else {
      setEditMode(target);
      setPairingSelection(null);
      setAddingPair(false);
      setAddPairSelection([]);
      setSaved(false);
      setError(null);
    }
  };

  const confirmModeChange = () => {
    // 変更を破棄してモード切替
    if (editMode === 'result') {
      setEdits(new Map(initialEdits));
    } else {
      setPairingEdits(new Map(initialPairingEdits));
      setDeletedIds(new Set());
      setNewPairs([]);
    }
    setEditMode(pendingMode!);
    setPendingMode(null);
    setShowModeChangeConfirm(false);
    setPairingSelection(null);
    setAddingPair(false);
    setAddPairSelection([]);
    setSaved(false);
    setError(null);
  };

  // ── ナビゲーション ──

  const handleBack = () => {
    if (hasChanges()) {
      setShowLeaveConfirm(true);
    } else {
      router.push('/history');
    }
  };

  // ── ヘルパー ──

  const playerName = (playerId: string) => {
    const p = players.find((pl) => pl.id === playerId);
    return p?.name ?? '不明';
  };

  const isDeletedPlayer = (playerId: string) => {
    const p = players.find((pl) => pl.id === playerId);
    return p?.deleted_at !== null && p?.deleted_at !== undefined;
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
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
                <Button onClick={async () => {
                  setShowLeaveConfirm(false);
                  if (editMode === 'result') await handleSaveResults();
                  else await handleSavePairing();
                  router.push('/history');
                }}>
                  保存して戻る
                </Button>
                <Button variant="danger" onClick={() => router.push('/history')}>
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
      </div>

      {/* モード切替 */}
      {matches.length > 0 && (
        <div className="mb-4 flex items-center gap-2">
          <Button
            variant={editMode === 'result' ? 'primary' : 'secondary'}
            onClick={() => editMode !== 'result' && switchMode('result')}
          >
            結果を編集
          </Button>
          <Button
            variant={editMode === 'pairing' ? 'primary' : 'secondary'}
            onClick={() => editMode !== 'pairing' && switchMode('pairing')}
          >
            対戦を編集
          </Button>
          {editMode === 'pairing' && pairingSelection && (
            <span className="text-sm text-blue-600">入れ替え先の選手をクリックしてください</span>
          )}
        </div>
      )}

      <ConfirmDialog
        open={showModeChangeConfirm}
        title="確認"
        message="変更が保存されていません。破棄してモードを切り替えますか？"
        confirmLabel="破棄して切替"
        confirmVariant="danger"
        cancelLabel="キャンセル"
        onConfirm={confirmModeChange}
        onCancel={() => { setShowModeChangeConfirm(false); setPendingMode(null); }}
      />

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

      {matches.length === 0 ? (
        <p className="text-sm text-gray-500">対戦データが見つかりません</p>
      ) : editMode === 'result' ? (
        /* ── 結果編集モード ── */
        <>
          <table className="w-full table-fixed rounded-lg border border-gray-200 bg-white text-sm">
            <colgroup>
              <col className="w-[11rem]" />
              <col className="w-[5rem]" />
              <col className="w-[11rem]" />
              <col />
            </colgroup>
            <thead>
              <tr className="border-b bg-gray-50 text-gray-600">
                <th className="px-3 py-2 text-center">選手1</th>
                <th className="px-2 py-2 text-center">枚差</th>
                <th className="px-3 py-2 text-center">選手2</th>
                <th className="px-3 py-2 text-center">備考</th>
              </tr>
            </thead>
            <tbody className="divide-y">
            {matches.map((match) => {
              const edit = edits.get(match.id);
              if (!edit) return null;
              const player1Name = match.player1?.name ?? '不明';
              const player2Name = match.player2?.name ?? '不明';

              return (
                <tr key={match.id}>
                  <td className="overflow-hidden px-3 py-2 text-right">
                    <button
                      type="button"
                      className={`block w-full truncate rounded-md border px-3 py-1.5 text-sm transition-colors ${
                        edit.winnerId === match.player1_id
                          ? 'border-green-500 bg-green-100 font-bold text-green-700'
                          : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                      }`}
                      onClick={() => updateEdit(match.id, 'winnerId', edit.winnerId === match.player1_id ? null : match.player1_id)}
                    >
                      {player1Name}
                      {match.player1?.deleted_at && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
                    </button>
                  </td>
                  <td className="px-2 py-2 text-center">
                    <input
                      id={`diff-${match.id}`}
                      type="text"
                      inputMode="numeric"
                      value={edit.cardDiff}
                      onChange={(e) => updateEdit(match.id, 'cardDiff', e.target.value.replace(/[^0-9]/g, ''))}
                      className="w-16 rounded-md border border-gray-300 px-2 py-1.5 text-center text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="-"
                    />
                  </td>
                  <td className="overflow-hidden px-3 py-2">
                    <button
                      type="button"
                      className={`block w-full truncate rounded-md border px-3 py-1.5 text-sm transition-colors ${
                        edit.winnerId === match.player2_id
                          ? 'border-green-500 bg-green-100 font-bold text-green-700'
                          : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                      }`}
                      onClick={() => updateEdit(match.id, 'winnerId', edit.winnerId === match.player2_id ? null : match.player2_id)}
                    >
                      {player2Name}
                      {match.player2?.deleted_at && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
                    </button>
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="text"
                      value={edit.note}
                      onChange={(e) => updateEdit(match.id, 'note', e.target.value)}
                      className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="備考"
                    />
                  </td>
                </tr>
              );
            })}
            </tbody>
          </table>

          <div className="mt-6 flex gap-2">
            <Button onClick={() => setShowConfirm(true)} disabled={saving}>
              {saving ? '保存中...' : '保存'}
            </Button>
            <ConfirmDialog
              open={showConfirm}
              title="確認"
              message="変更を保存しますか？"
              confirmLabel="保存"
              confirmVariant="primary"
              cancelLabel="キャンセル"
              onConfirm={() => { setShowConfirm(false); handleSaveResults(); }}
              onCancel={() => setShowConfirm(false)}
            />
          </div>
        </>
      ) : (
        /* ── 対戦編集モード ── */
        <>
          <table className="w-full table-fixed rounded-lg border border-gray-200 bg-white text-sm">
            <colgroup>
              <col className="w-[11rem]" />
              <col className="w-8" />
              <col className="w-[11rem]" />
              <col />
            </colgroup>
            <thead>
              <tr className="border-b bg-gray-50 text-gray-600">
                <th className="px-3 py-2 text-center">選手1</th>
                <th className="px-1 py-2" />
                <th className="px-3 py-2 text-center">選手2</th>
                <th className="px-3 py-2 text-center">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y">
            {matches.map((match) => {
              const pairing = pairingEdits.get(match.id);
              if (!pairing) return null;
              const isDeleted = deletedIds.has(match.id);

              if (isDeleted) {
                return (
                  <tr key={match.id} className="bg-gray-50">
                    <td colSpan={3} className="px-3 py-2 text-sm text-gray-400 line-through">
                      {playerName(pairing.player1Id)} vs {playerName(pairing.player2Id)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => handleUndoDelete(match.id)}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        元に戻す
                      </button>
                    </td>
                  </tr>
                );
              }

              const isP1Selected = pairingSelection?.matchId === match.id && pairingSelection?.position === 'player1';
              const isP2Selected = pairingSelection?.matchId === match.id && pairingSelection?.position === 'player2';
              const isSwapTarget = pairingSelection !== null && !isP1Selected && !isP2Selected;

              return (
                <tr key={match.id}>
                  <td className="overflow-hidden px-3 py-2 text-right">
                    <button
                      type="button"
                      draggable
                      onDragStart={(e) => handlePairingDragStart(e, match.id, 'player1')}
                      onDragOver={handlePairingDragOver}
                      onDrop={(e) => handlePairingDrop(e, match.id, 'player1')}
                      className={`block w-full cursor-grab truncate rounded-md border px-3 py-1.5 text-sm transition-colors ${
                        isP1Selected
                          ? 'border-blue-500 bg-blue-100 font-bold text-blue-700'
                          : isSwapTarget
                            ? 'border-blue-300 bg-white text-gray-700 hover:bg-blue-50'
                            : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                      }`}
                      onClick={() => handlePairingPlayerClick(match.id, 'player1')}
                    >
                      {playerName(pairing.player1Id)}
                      {isDeletedPlayer(pairing.player1Id) && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
                    </button>
                  </td>
                  <td className="px-1 py-2 text-center text-xs text-gray-400">vs</td>
                  <td className="overflow-hidden px-3 py-2">
                    <button
                      type="button"
                      draggable
                      onDragStart={(e) => handlePairingDragStart(e, match.id, 'player2')}
                      onDragOver={handlePairingDragOver}
                      onDrop={(e) => handlePairingDrop(e, match.id, 'player2')}
                      className={`block w-full cursor-grab truncate rounded-md border px-3 py-1.5 text-sm transition-colors ${
                        isP2Selected
                          ? 'border-blue-500 bg-blue-100 font-bold text-blue-700'
                          : isSwapTarget
                            ? 'border-blue-300 bg-white text-gray-700 hover:bg-blue-50'
                            : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                      }`}
                      onClick={() => handlePairingPlayerClick(match.id, 'player2')}
                    >
                      {playerName(pairing.player2Id)}
                      {isDeletedPlayer(pairing.player2Id) && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
                    </button>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleDeletePair(match.id)}
                      className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500"
                      aria-label="ペアを削除"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                      </svg>
                    </button>
                  </td>
                </tr>
              );
            })}

            {/* 新規ペア */}
            {newPairs.map((pair, i) => (
              <tr key={`new-${i}`} className="bg-green-50">
                <td className="overflow-hidden px-3 py-2 text-right">
                  <span className="block truncate rounded-md border border-green-300 bg-white px-3 py-1.5 text-sm">
                    {playerName(pair.player1Id)}
                  </span>
                </td>
                <td className="px-1 py-2 text-center text-xs text-gray-400">vs</td>
                <td className="overflow-hidden px-3 py-2">
                  <span className="block truncate rounded-md border border-green-300 bg-white px-3 py-1.5 text-sm">
                    {playerName(pair.player2Id)}
                  </span>
                </td>
                <td className="px-3 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => handleRemoveNewPair(i)}
                    className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500"
                    aria-label="追加を取消"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                    </svg>
                  </button>
                </td>
              </tr>
            ))}
            </tbody>
          </table>

          {/* ペア追加UI */}
          {addingPair ? (
            <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-medium text-gray-700">
                  選手を2名選択してください{addPairSelection.length > 0 && `（${addPairSelection.length}/2）`}
                </span>
                <button
                  type="button"
                  onClick={() => { setAddingPair(false); setAddPairSelection([]); }}
                  className="text-xs text-gray-500 hover:underline"
                >
                  キャンセル
                </button>
              </div>
              {availablePlayers.length === 0 ? (
                <p className="text-xs text-gray-400">追加可能な選手がいません</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {availablePlayers.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleAddPairPlayerClick(p.id)}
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
              <Button variant="secondary" onClick={() => setAddingPair(true)}>
                ペアを追加
              </Button>
            </div>
          )}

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
              onConfirm={() => { setShowConfirm(false); handleSavePairing(); }}
              onCancel={() => setShowConfirm(false)}
            />
          </div>
        </>
      )}
    </div>
  );
}

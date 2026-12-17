'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';

import { apiFetch } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import { MAX_CARD_DIFF } from '@/constants/match';
import { playerMatchesKeyword } from '@/utils/player-search';
import { mapById } from '@/utils/collection';
import { useSubmitGuard } from '@/hooks/use-submit-guard';
import type {
  EditPlayer,
  MatchRaw,
  MatchEditData,
  ResultEditState,
  PairingSelection,
  PairingEdit,
} from '../utils/types';

type UseMatchEditParams = {
  date: string;
  matchNo: string;
};

/** 結果・対戦の保存オプション */
export type MatchEditSaveOptions = {
  /**
   * 成功後に画面遷移する場合は true（保存中状態を解除せず、遷移完了までの再送信を防ぐ）
   * 未指定時は保存後もこの画面に留まるため、成功時も保存中状態を解除する
   */
  keepSavingOnSuccess?: boolean;
};

export function useMatchEdit({ date, matchNo }: UseMatchEditParams) {
  // ── 共通 state ──
  const [matches, setMatches] = useState<MatchEditData[]>([]);
  const [players, setPlayers] = useState<EditPlayer[]>([]);
  const [loading, setLoading] = useState(true);
  // 保存・削除の送信ガード（同一ティックの連打でも API を 1 回しか呼ばない）
  const { submitting: saving, beginSubmit, endSubmit } = useSubmitGuard();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editMode, setEditMode] = useState<'result' | 'pairing'>('result');

  // ── 結果編集 state ──
  const [edits, setEdits] = useState<Map<string, ResultEditState>>(new Map());
  const [initialEdits, setInitialEdits] = useState<Map<string, ResultEditState>>(new Map());

  // ── 対戦編集 state ──
  const [pairingEdits, setPairingEdits] = useState<Map<string, PairingEdit>>(new Map());
  const [initialPairingEdits, setInitialPairingEdits] = useState<Map<string, PairingEdit>>(new Map());
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [newPairs, setNewPairs] = useState<PairingEdit[]>([]);
  const [pairingSelection, setPairingSelection] = useState<PairingSelection>(null);
  const [addingPair, setAddingPair] = useState(false);
  const [addPairSelection, setAddPairSelection] = useState<string[]>([]);
  const [addPairSearch, setAddPairSearch] = useState('');

  // ── 選手変更 state ──
  const [replacingPlayer, setReplacingPlayer] = useState<{ matchId: string; position?: 'player1' | 'player2' } | null>(null);
  const [replaceSearch, setReplaceSearch] = useState('');
  const [replaceCandidate, setReplaceCandidate] = useState<string | null>(null);

  // ── 休み編集 state ──
  // 休みは match_no 単位で高々 1 名という前提のため単一の player_id で保持する（未設定は null）
  const [restPlayerId, setRestPlayerId] = useState<string | null>(null);
  const [initialRestPlayerId, setInitialRestPlayerId] = useState<string | null>(null);
  const [editingRest, setEditingRest] = useState(false);
  const [restSearch, setRestSearch] = useState('');

  // ── データ取得 ──

  /**
   * 試合・選手・休みを取得して編集 state を初期化する
   * isStale が true を返す応答は破棄済み（effect のクリーンアップ後）として state に反映しない。
   * StrictMode の二重実行等で遅れて返った古い応答が、ユーザーの編集を初期値で上書きするのを防ぐ
   * 保存後の再取得では省略し、従来どおり保存済みの値で初期化する
   */
  const fetchMatches = useCallback(async (isStale: () => boolean = () => false) => {
    // StrictMode では初回の effect が取得開始前にクリーンアップされるため、無駄なリクエストを送らない
    if (isStale()) return;
    setLoading(true);
    try {
      // 削除済みの選手の名前も解決できるよう削除済みを含めて取得する（Issue #173）
      // 入れ替え・ペア追加・休みの候補は deleted_at で現役の選手に絞る
      const [matchesRes, playersRes, restsRes] = await Promise.all([
        apiFetch(`/api/matches?date_from=${date}&date_to=${date}`),
        apiFetch(playersApiPath('all', { includeDeleted: true })),
        apiFetch(`/api/match-rests?date_from=${date}`),
      ]);
      if (isStale()) return;
      if (!matchesRes.ok) throw new Error('対戦データの取得に失敗しました');
      if (!playersRes.ok) throw new Error('選手データの取得に失敗しました');

      const matchesRaw: MatchRaw[] = await matchesRes.json();
      const playersData: EditPlayer[] = await playersRes.json();
      // 休みの JSON 読み込みを含め、state へ反映する前に全ての await を済ませる
      // （途中で破棄されたときに一部の state だけ古い応答で更新されるのを防ぐ）
      let restsData: { player_id: string; date: string; match_no: number }[] | null = null;
      if (restsRes.ok) restsData = await restsRes.json();
      if (isStale()) return;
      setPlayers(playersData);
      const playerMap = mapById(playersData);

      const filtered: MatchEditData[] = matchesRaw
        .filter((m) => m.match_no === Number(matchNo))
        .map((m) => ({
          ...m,
          player1: playerMap.get(m.player1_id) ?? null,
          player2: playerMap.get(m.player2_id) ?? null,
        }));
      setMatches(filtered);

      const initial = new Map<string, ResultEditState>();
      for (const m of filtered) {
        initial.set(m.id, {
          winnerId: m.winner_id,
          cardDiff: m.card_diff !== null ? String(m.card_diff) : '',
          note: m.note ?? '',
        });
      }
      setEdits(initial);
      setInitialEdits(new Map(initial));

      const initialPairing = new Map<string, PairingEdit>();
      for (const m of filtered) {
        initialPairing.set(m.id, { player1Id: m.player1_id, player2Id: m.player2_id });
      }
      setPairingEdits(initialPairing);
      setInitialPairingEdits(new Map(initialPairing));
      setDeletedIds(new Set());
      setNewPairs([]);

      // この試合番号の休み選手を反映する（休みが居ない場合は null）
      let currentRestPlayerId: string | null = null;
      if (restsData) {
        const rest = restsData.find((r) => r.date === date && r.match_no === Number(matchNo));
        currentRestPlayerId = rest?.player_id ?? null;
      }
      setRestPlayerId(currentRestPlayerId);
      setInitialRestPlayerId(currentRestPlayerId);
      setEditingRest(false);
      setRestSearch('');
    } catch (e) {
      if (isStale()) return;
      setError(e instanceof Error ? e.message : 'エラーが発生しました');
    } finally {
      if (!isStale()) setLoading(false);
    }
  }, [date, matchNo]);

  // 保存後の再取得（savePairing）と共有する取得処理のため、effect 内で同期的に setState しないよう
  // マイクロタスクへ逃がす（SPEC_01「取得（共通フック useAsyncResource）」と同じ方針）
  // クリーンアップ後に返った応答は破棄する（選手編集ページの初回取得と同じ方針）
  useEffect(() => {
    let ignore = false;
    void Promise.resolve().then(() => fetchMatches(() => ignore));
    return () => {
      ignore = true;
    };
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
    if (restPlayerId !== initialRestPlayerId) return true;
    for (const [id, pairing] of pairingEdits) {
      const initial = initialPairingEdits.get(id);
      if (!initial) return true;
      if (pairing.player1Id !== initial.player1Id || pairing.player2Id !== initial.player2Id) return true;
    }
    return false;
  }, [pairingEdits, initialPairingEdits, deletedIds, newPairs, restPlayerId, initialRestPlayerId]);

  const hasChanges = useCallback(() => {
    return editMode === 'result' ? hasResultChanges() : hasPairingChanges();
  }, [editMode, hasResultChanges, hasPairingChanges]);

  // ── 結果編集 ──

  const updateEdit = (id: string, field: keyof ResultEditState, value: string | null) => {
    setEdits((prev) => {
      const next = new Map(prev);
      const current = next.get(id);
      if (!current) return prev;
      next.set(id, { ...current, [field]: value });
      return next;
    });
    setSaved(false);
  };

  /**
   * 結果の編集を保存する
   * @returns 保存に成功したら true。失敗・送信中の再呼び出しは false
   */
  const saveResults = async (options: MatchEditSaveOptions = {}): Promise<boolean> => {
    if (!beginSubmit()) return false;
    setError(null);
    try {
      for (const [id, edit] of edits) {
        const diff = edit.cardDiff ? parseInt(edit.cardDiff, 10) : null;
        if (edit.cardDiff && (isNaN(diff!) || diff! < 0 || diff! > MAX_CARD_DIFF)) {
          setError(`枚数差は0〜${MAX_CARD_DIFF}の整数で入力してください`);
          endSubmit();
          return false;
        }

        const res = await apiFetch(`/api/matches/${id}`, {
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
      if (!options.keepSavingOnSuccess) endSubmit();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました');
      endSubmit();
      return false;
    }
  };

  // ── 対戦編集: 選手入れ替え ──

  /** matchId または new-N の仮IDからペアデータを取得する */
  const getPairing = (id: string): PairingEdit | undefined => {
    if (id.startsWith('new-')) {
      return newPairs[Number(id.slice(4))];
    }
    return pairingEdits.get(id);
  };

  /** matchId または new-N の仮IDでペアデータを更新する */
  const updatePairing = (id: string, pairing: PairingEdit) => {
    if (id.startsWith('new-')) {
      const index = Number(id.slice(4));
      setNewPairs((prev) => prev.map((p, i) => (i === index ? pairing : p)));
    } else {
      setPairingEdits((prev) => {
        const next = new Map(prev);
        next.set(id, pairing);
        return next;
      });
    }
  };

  const swapPairingPlayers = (
    srcMatchId: string,
    srcPosition: 'player1' | 'player2',
    dstMatchId: string,
    dstPosition: 'player1' | 'player2',
  ) => {
    const srcPairing = getPairing(srcMatchId);
    const dstPairing = getPairing(dstMatchId);
    if (!srcPairing || !dstPairing) return;

    const srcKey = srcPosition === 'player1' ? 'player1Id' : 'player2Id';
    const dstKey = dstPosition === 'player1' ? 'player1Id' : 'player2Id';

    const srcPlayerId = srcPairing[srcKey];
    const dstPlayerId = dstPairing[dstKey];

    if (srcMatchId === dstMatchId) {
      updatePairing(dstMatchId, { ...srcPairing, [srcKey]: dstPlayerId, [dstKey]: srcPlayerId });
    } else {
      updatePairing(srcMatchId, { ...srcPairing, [srcKey]: dstPlayerId });
      updatePairing(dstMatchId, { ...dstPairing, [dstKey]: srcPlayerId });
    }
    setSaved(false);
  };

  const selectPairingPlayer = (matchId: string, position: 'player1' | 'player2') => {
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

  const dragSwapPairingPlayers = (
    srcMatchId: string,
    srcPosition: 'player1' | 'player2',
    dstMatchId: string,
    dstPosition: 'player1' | 'player2',
  ) => {
    setPairingSelection(null);
    swapPairingPlayers(srcMatchId, srcPosition, dstMatchId, dstPosition);
  };

  // ── 対戦編集: ペア削除 ──

  const deletePair = (matchId: string) => {
    setDeletedIds((prev) => new Set(prev).add(matchId));
    setPairingSelection(null);
    setSaved(false);
  };

  const undoDeletePair = (matchId: string) => {
    setDeletedIds((prev) => {
      const next = new Set(prev);
      next.delete(matchId);
      return next;
    });
  };

  // ── 対戦編集: ペア追加 ──

  const usedPlayerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, pairing] of pairingEdits) {
      if (!deletedIds.has(id)) {
        ids.add(pairing.player1Id);
        ids.add(pairing.player2Id);
      }
    }
    for (const pair of newPairs) {
      ids.add(pair.player1Id);
      ids.add(pair.player2Id);
    }
    // 休み選手をペア追加・入れ替えの候補から除外する（休みと対戦の二重登場を防ぐ）
    if (restPlayerId) ids.add(restPlayerId);
    return ids;
  }, [pairingEdits, deletedIds, newPairs, restPlayerId]);

  const availablePlayers = useMemo(
    () => players.filter((p) => !p.deleted_at && !usedPlayerIds.has(p.id)),
    [players, usedPlayerIds],
  );

  const addPairSearchResults = useMemo(() => {
    if (!addPairSearch) return availablePlayers;
    const q = addPairSearch.toLowerCase();
    return availablePlayers.filter((p) => playerMatchesKeyword(p, q));
  }, [availablePlayers, addPairSearch]);

  const selectAddPairPlayer = (playerId: string) => {
    if (addPairSelection.includes(playerId)) {
      setAddPairSelection(addPairSelection.filter((id) => id !== playerId));
      return;
    }
    if (addPairSelection.length >= 2) return;

    const next = [...addPairSelection, playerId];
    if (next.length === 2) {
      setNewPairs((pairs) => [...pairs, { player1Id: next[0], player2Id: next[1] }]);
      setAddPairSelection([]);
      setAddPairSearch('');
      setAddingPair(false);
      setSaved(false);
    } else {
      setAddPairSelection(next);
    }
  };

  const startAddingPair = () => setAddingPair(true);

  const cancelAddingPair = () => {
    setAddingPair(false);
    setAddPairSelection([]);
    setAddPairSearch('');
  };

  const removeNewPair = (index: number) => {
    setNewPairs((prev) => prev.filter((_, i) => i !== index));
  };

  // ── 対戦編集: 選手変更 ──

  const startReplacePlayer = (matchId: string) => {
    if (pairingSelection && pairingSelection.matchId === matchId) {
      setReplacingPlayer({ matchId, position: pairingSelection.position });
    } else {
      setReplacingPlayer({ matchId });
    }
    setReplaceSearch('');
    setReplaceCandidate(null);
    setPairingSelection(null);
  };

  const selectReplacePosition = (matchId: string, position: 'player1' | 'player2') => {
    setReplacingPlayer({ matchId, position });
    setReplaceSearch('');
    setReplaceCandidate(null);
  };

  const cancelReplacePlayer = () => {
    setReplacingPlayer(null);
    setReplaceSearch('');
    setReplaceCandidate(null);
  };

  const selectReplaceCandidate = (playerId: string) => {
    setReplaceCandidate(playerId);
  };

  const confirmReplacePlayer = () => {
    if (!replacingPlayer || !replacingPlayer.position || !replaceCandidate) return;
    const { matchId, position } = replacingPlayer;
    const key = position === 'player1' ? 'player1Id' : 'player2Id';
    const pairing = getPairing(matchId);
    if (pairing) {
      updatePairing(matchId, { ...pairing, [key]: replaceCandidate });
    }
    setReplacingPlayer(null);
    setReplaceSearch('');
    setReplaceCandidate(null);
    setSaved(false);
  };

  const replaceSearchResults = useMemo(() => {
    if (!replacingPlayer) return [];
    const query = replaceSearch.trim().toLowerCase();
    return players.filter((p) => {
      if (p.deleted_at) return false;
      if (usedPlayerIds.has(p.id)) return false;
      if (!query) return true;
      return playerMatchesKeyword(p, query);
    });
  }, [replacingPlayer, replaceSearch, players, usedPlayerIds]);

  // ── 対戦編集: 休み ──

  const startEditingRest = () => {
    setEditingRest(true);
    setRestSearch('');
  };

  const cancelEditingRest = () => {
    setEditingRest(false);
    setRestSearch('');
  };

  /** 休み選手を設定する（既にペアに使われている選手は候補に出さないため衝突しない） */
  const selectRestPlayer = (playerId: string) => {
    setRestPlayerId(playerId);
    setEditingRest(false);
    setRestSearch('');
    setSaved(false);
  };

  /** 休みを解除する（対戦に戻せるよう usedPlayerIds からも外れる） */
  const clearRest = () => {
    setRestPlayerId(null);
    setEditingRest(false);
    setRestSearch('');
    setSaved(false);
  };

  // 休み候補は「削除されておらず、現在ペア・他の休みに使われていない選手」から選ぶ
  const restSearchResults = useMemo(() => {
    const query = restSearch.trim().toLowerCase();
    return players.filter((p) => {
      if (p.deleted_at) return false;
      if (usedPlayerIds.has(p.id)) return false;
      if (!query) return true;
      return playerMatchesKeyword(p, query);
    });
  }, [restSearch, players, usedPlayerIds]);

  /** match-rests API を呼び、失敗時は fallbackMessage を伴う Error を投げる共通処理 */
  const requestRest = async (
    method: 'PUT' | 'DELETE',
    body: Record<string, unknown>,
    fallbackMessage: string,
  ) => {
    const res = await apiFetch('/api/match-rests', {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, matchNo: Number(matchNo), ...body }),
    });
    if (!res.ok) {
      const data = await res.json();
      throw new Error(data.error || fallbackMessage);
    }
  };

  /** 休みの変更を永続化する（設定は PUT、解除は DELETE） */
  const persistRestChange = async () => {
    if (restPlayerId === initialRestPlayerId) return;
    if (restPlayerId) {
      await requestRest('PUT', { playerId: restPlayerId }, '休みの保存に失敗しました');
    } else {
      await requestRest('DELETE', {}, '休みの解除に失敗しました');
    }
  };

  /** 試合が丸ごと消える経路で休みレコードのオーファン化を防ぐ */
  const deleteRestForMatch = async () => {
    await requestRest('DELETE', {}, '休みの削除に失敗しました');
  };

  // ── 対戦編集: 保存 ──

  /**
   * 対戦の編集（削除・入れ替え・追加・休み）を保存する
   * @returns 保存に成功したら true。失敗・送信中の再呼び出しは false
   */
  const savePairing = async (options: MatchEditSaveOptions = {}): Promise<boolean> => {
    if (!beginSubmit()) return false;
    setError(null);
    try {
      for (const id of deletedIds) {
        const res = await apiFetch(`/api/matches/${id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error || '削除に失敗しました');
        }
      }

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
        const res = await apiFetch(`/api/matches/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updateBody),
        });
        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error || '更新に失敗しました');
        }
      }

      if (newPairs.length > 0) {
        const res = await apiFetch('/api/matches', {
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

      // 全ペア削除で試合が空になった場合は休みごと消してから番号を詰める
      const allDeleted = matches.length > 0 && deletedIds.size === matches.length && newPairs.length === 0;
      if (allDeleted) {
        // 試合が消える以上、休みレコードも残さない（オーファン化・誤紐付けを防ぐ）
        await deleteRestForMatch();
        await apiFetch('/api/matches/shift', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date }),
        });
      } else {
        // 試合が残る場合のみ休みの変更を反映する
        await persistRestChange();
      }

      setSaved(true);
      await fetchMatches();
      if (!options.keepSavingOnSuccess) endSubmit();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました');
      endSubmit();
      return false;
    }
  };

  // ── モード切替 ──

  const resetPairingState = () => {
    setPairingSelection(null);
    setAddingPair(false);
    setAddPairSelection([]);
    setEditingRest(false);
    setRestSearch('');
  };

  const switchMode = (target: 'result' | 'pairing') => {
    setEditMode(target);
    resetPairingState();
    setSaved(false);
    setError(null);
  };

  const discardAndSwitchMode = (target: 'result' | 'pairing') => {
    if (editMode === 'result') {
      setEdits(new Map(initialEdits));
    } else {
      setPairingEdits(new Map(initialPairingEdits));
      setDeletedIds(new Set());
      setNewPairs([]);
      setRestPlayerId(initialRestPlayerId);
      setEditingRest(false);
      setRestSearch('');
    }
    switchMode(target);
  };

  // ── ヘルパー ──

  const playerName = useCallback((playerId: string) => {
    const p = players.find((pl) => pl.id === playerId);
    return p?.name ?? '不明';
  }, [players]);

  const isDeletedPlayer = useCallback((playerId: string) => {
    const p = players.find((pl) => pl.id === playerId);
    return p?.deleted_at != null;
  }, [players]);

  return {
    // 共通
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

    // 結果編集
    edits,
    updateEdit,
    saveResults,

    // 対戦編集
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

    // 選手変更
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

    // 休み編集
    restPlayerId,
    editingRest,
    restSearch,
    setRestSearch,
    restSearchResults,
    startEditingRest,
    cancelEditingRest,
    selectRestPlayer,
    clearRest,

    // モード切替
    switchMode,
    discardAndSwitchMode,

    // 保存済みの内容を読み直す（団体戦の変更を別の API で保存した後に使う．未保存の編集は破棄される）
    reload: () => fetchMatches(),

    // 試合削除
    // 成功時は呼び出し側が画面遷移するため保存中状態を解除しない（遷移完了までの再送信を防ぐ）
    // 戻り値: 削除に成功したら true。失敗・送信中の再呼び出しは false（呼び出し側は遷移しない）
    deleteMatch: async (): Promise<boolean> => {
      if (!beginSubmit()) return false;
      setError(null);
      try {
        for (const match of matches) {
          const res = await apiFetch(`/api/matches/${match.id}`, { method: 'DELETE' });
          if (!res.ok) {
            const data = await res.json();
            throw new Error(data.error || '削除に失敗しました');
          }
        }
        // 試合を丸ごと消すため、休みレコードも合わせて削除する（オーファン化・誤紐付けを防ぐ）
        await deleteRestForMatch();
        // 削除後に試合番号を詰める
        await apiFetch('/api/matches/shift', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date }),
        });
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : '削除に失敗しました');
        endSubmit();
        return false;
      }
    },
  };
}

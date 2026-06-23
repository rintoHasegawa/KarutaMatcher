'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';

import { playersApiPath } from '@/constants/api';
import { MAX_CARD_DIFF } from '@/constants/match';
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

export function useMatchEdit({ date, matchNo }: UseMatchEditParams) {
  // ── 共通 state ──
  const [matches, setMatches] = useState<MatchEditData[]>([]);
  const [players, setPlayers] = useState<EditPlayer[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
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

  // ── データ取得 ──

  const fetchMatches = useCallback(async () => {
    setLoading(true);
    try {
      const [matchesRes, playersRes] = await Promise.all([
        fetch(`/api/matches?date_from=${date}&date_to=${date}`),
        fetch(playersApiPath()),
      ]);
      if (!matchesRes.ok) throw new Error('対戦データの取得に失敗しました');
      if (!playersRes.ok) throw new Error('選手データの取得に失敗しました');

      const matchesRaw: MatchRaw[] = await matchesRes.json();
      const playersData: EditPlayer[] = await playersRes.json();
      setPlayers(playersData);
      const playerMap = new Map(playersData.map((p) => [p.id, p]));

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

  const saveResults = async () => {
    setSaving(true);
    setError(null);
    try {
      for (const [id, edit] of edits) {
        const diff = edit.cardDiff ? parseInt(edit.cardDiff, 10) : null;
        if (edit.cardDiff && (isNaN(diff!) || diff! < 0 || diff! > MAX_CARD_DIFF)) {
          setError(`枚数差は0〜${MAX_CARD_DIFF}の整数で入力してください`);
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
    return ids;
  }, [pairingEdits, deletedIds, newPairs]);

  const availablePlayers = useMemo(
    () => players.filter((p) => !p.deleted_at && !usedPlayerIds.has(p.id)),
    [players, usedPlayerIds],
  );

  const addPairSearchResults = useMemo(() => {
    if (!addPairSearch) return availablePlayers;
    const q = addPairSearch.toLowerCase();
    return availablePlayers.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.name_kana.toLowerCase().includes(q),
    );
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
      return p.name.toLowerCase().includes(query) || p.name_kana.toLowerCase().includes(query);
    });
  }, [replacingPlayer, replaceSearch, players, usedPlayerIds]);

  // ── 対戦編集: 保存 ──

  const savePairing = async () => {
    setSaving(true);
    setError(null);
    try {
      for (const id of deletedIds) {
        const res = await fetch(`/api/matches/${id}`, { method: 'DELETE' });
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

      // 全ペア削除で試合が空になった場合は番号を詰める
      const allDeleted = deletedIds.size === matches.length && newPairs.length === 0;
      if (allDeleted) {
        await fetch('/api/matches/shift', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date }),
        });
      }

      setSaved(true);
      await fetchMatches();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  // ── モード切替 ──

  const resetPairingState = () => {
    setPairingSelection(null);
    setAddingPair(false);
    setAddPairSelection([]);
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
    return p?.deleted_at !== null && p?.deleted_at !== undefined;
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
    availablePlayers,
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

    // モード切替
    switchMode,
    discardAndSwitchMode,

    // 試合削除
    deleteMatch: async () => {
      setSaving(true);
      setError(null);
      try {
        for (const match of matches) {
          const res = await fetch(`/api/matches/${match.id}`, { method: 'DELETE' });
          if (!res.ok) {
            const data = await res.json();
            throw new Error(data.error || '削除に失敗しました');
          }
        }
        // 削除後に試合番号を詰める
        await fetch('/api/matches/shift', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date }),
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : '削除に失敗しました');
        setSaving(false);
        throw e;
      } finally {
        setSaving(false);
      }
    },
  };
}

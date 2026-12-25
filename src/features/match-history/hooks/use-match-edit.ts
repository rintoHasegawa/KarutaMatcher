'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import { MAX_CARD_DIFF } from '@/constants/match';
import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { type RealtimeTable } from '@/constants/realtime';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { useSharedForm, type CompositionHandlers } from '@/hooks/use-shared-form';
import { createPlayerKeywordMatcher } from '@/utils/player-search';
import { mapById } from '@/utils/collection';
import { useSubmitGuard } from '@/hooks/use-submit-guard';
import { isDirtyEntry, isSameValue } from '@/utils/shared-form-store';
import {
  addsDuplicatePlayers,
  EMPTY_PAIRING,
  findPair,
  hasNoPairs,
  isNewPairId,
  isReplacedMatch,
  isSameMatch,
  parsePairing,
  replacePairPlayer,
  savedPairing,
  swapPairPlayers,
  toPairingChanges,
  type PairingComposition,
} from '../utils/pairing-composition';
import {
  PAIRING_KEY,
  type ResultField,
  RESULT_FIELDS,
  resultKey,
  isResultKey,
  isPairingKey,
  SHARED_FORM_OPTIONS,
  toResultEditState,
  readSavedPairing,
  readPairing,
  toSavedValues,
  toResultChanges,
} from '../utils/match-edit-fields';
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
  /** 入力途中の内容を共有する画面のパス（在席情報のパスと同じ形．省略すると共有しない） */
  sharePath?: string;
};

/** 編集画面に出している内容のテーブル */
const MATCH_EDIT_TABLES: readonly RealtimeTable[] = ['matches', 'match_rests', 'players'];

/** 結果の保存（PUT /api/matches/results）の衝突 */
type ResultConflict = { id: string; field: 'match' | 'players' | ResultField; current?: string | number | null };

/** 結果・対戦の保存オプション */
export type MatchEditSaveOptions = {
  /**
   * 成功後に画面遷移する場合は true（保存中状態を解除せず、遷移完了までの再送信を防ぐ）
   * 未指定時は保存後もこの画面に留まるため、成功時も保存中状態を解除する
   */
  keepSavingOnSuccess?: boolean;
};

/** 試合単位の編集（結果・組み合わせ・休み）の状態と保存．入力途中の内容は同じ画面を開いている人と共有する */
export function useMatchEdit({ date, matchNo, sharePath }: UseMatchEditParams) {
  // ── 共通 state ──
  const [matches, setMatches] = useState<MatchEditData[]>([]);
  const [players, setPlayers] = useState<EditPlayer[]>([]);
  const [loading, setLoading] = useState(true);
  // 保存・削除の送信ガード（同一ティックの連打でも API を 1 回しか呼ばない）
  const { submitting: saving, beginSubmit, endSubmit } = useSubmitGuard();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** ほかの人の変更で，入力途中の結果が消えた・保存できなかったことの知らせ */
  const [matchChanged, setMatchChanged] = useState(false);
  /** 編集していた試合が，番号の詰め直しで別の試合に替わった（この画面では，もう編集も保存もさせない） */
  const [matchReplaced, setMatchReplaced] = useState(false);
  const matchReplacedRef = useRef(false);
  /** 試合の削除を，別の試合に替わったために止めたか（知らせの文言を分ける） */
  const [replacedOnDelete, setReplacedOnDelete] = useState(false);
  /** 自分が削除を送った対戦の ID（途中で失敗してやり直すとき，消えた分をほかの人の変更とみなさないため） */
  const ownDeletedIdsRef = useRef(new Set<string>());
  const [editMode, setEditMode] = useState<'result' | 'pairing'>('result');

  // ── 入力途中の内容（同じ画面を開いている人と共有する） ──
  const form = useSharedForm({ path: sharePath ?? null, options: SHARED_FORM_OPTIONS });
  const { store, snapshot, valueOf } = form;

  /** 入力途中の結果が，対戦ごと無くなった（知らせを消すまで覚えておく） */
  const hasLostResultRef = useRef(false);
  const reportMatchChanged = useCallback(() => {
    hasLostResultRef.current = true;
    setMatchChanged(true);
  }, []);
  const clearMatchChanged = () => {
    hasLostResultRef.current = false;
    setMatchChanged(false);
  };
  /** 別の試合に替わったことを記録し，前の試合の組み合わせの入力を捨てる */
  const reportMatchReplaced = useCallback(() => {
    matchReplacedRef.current = true;
    setMatchReplaced(true);
    store.discard([PAIRING_KEY]);
  }, [store]);
  /** 最後に表示していた（空でない）組み合わせ．まだ一度も表示していなければ null */
  const lastPairingRef = useRef<PairingComposition | null>(null);

  // 結果編集: 対戦の ID → 今の入力
  const edits = useMemo(() => {
    const map = new Map<string, ResultEditState>();
    for (const m of matches) {
      const saved = toResultEditState(m);
      const read = <K extends ResultField>(field: K): ResultEditState[K] => {
        const value = valueOf(resultKey(m, field));
        return value === undefined ? saved[field] : (value as ResultEditState[K]);
      };
      map.set(m.id, { winnerId: read('winnerId'), cardDiff: read('cardDiff'), note: read('note') });
    }
    return map;
  }, [matches, valueOf]);

  // 対戦編集: 全体を 1 つの欄として共有し，画面にはこれまでの形（ペア・削除・追加・休み）に分けて渡す
  const composition = useMemo(() => readPairing(snapshot), [snapshot]);
  const pairingEdits = useMemo(
    () =>
      new Map<string, PairingEdit>(
        Object.entries(composition.pairs).map(([id, [player1Id, player2Id]]) => [id, { player1Id, player2Id }]),
      ),
    [composition],
  );
  const deletedIds = useMemo(() => new Set(composition.deleted), [composition]);
  const newPairs = useMemo(
    () => composition.added.map(([player1Id, player2Id]): PairingEdit => ({ player1Id, player2Id })),
    [composition],
  );
  // 休みは match_no 単位で高々 1 名という前提のため単一の player_id で保持する（未設定は null）
  const restPlayerId = composition.rest;

  // ── 対戦編集の，この画面だけの state（選択中・検索・開いている欄） ──
  const [pairingSelection, setPairingSelection] = useState<PairingSelection>(null);
  const [addingPair, setAddingPair] = useState(false);
  const [addPairSelection, setAddPairSelection] = useState<string[]>([]);
  const [addPairSearch, setAddPairSearch] = useState('');

  // ── 選手変更 state ──
  const [replacingPlayer, setReplacingPlayer] = useState<{ matchId: string; position?: 'player1' | 'player2' } | null>(null);
  const [replaceSearch, setReplaceSearch] = useState('');
  const [replaceCandidate, setReplaceCandidate] = useState<string | null>(null);

  // ── 休み編集 state ──
  const [editingRest, setEditingRest] = useState(false);
  const [restSearch, setRestSearch] = useState('');

  // 追加したペアは並び順（new-N）で指すため，ほかの人の操作で並びが変わると，選んでいた位置が別のペアを指しうる
  const pairingRevision = snapshot.remoteRevisions.get(PAIRING_KEY) ?? 0;
  const [seenPairingRevision, setSeenPairingRevision] = useState(0);
  if (pairingRevision !== seenPairingRevision) {
    setSeenPairingRevision(pairingRevision);
    if (pairingSelection && isNewPairId(pairingSelection.matchId)) setPairingSelection(null);
    if (replacingPlayer && isNewPairId(replacingPlayer.matchId)) setReplacingPlayer(null);
  }

  // ── データ取得 ──

  /** 取得の番号と，画面に反映した最後の番号（続けて取り直したとき，遅れて届いた古い応答で上書きしないため） */
  const lastRequestRef = useRef(0);
  const lastAppliedRef = useRef(0);
  /** 最後に取得した対戦（await の後など，描画を待たずに最新の内容を見るため） */
  const latestMatchesRef = useRef<MatchEditData[]>([]);

  /**
   * 試合・選手・休みを取得して，保存済みの内容を差し替える（まだ保存していない入力は残す）
   * isStale が true を返す応答は破棄済み（effect のクリーンアップ後）として state に反映しない。
   * StrictMode の二重実行等で遅れて返った古い応答が、新しい表示を上書きするのを防ぐ
   * @param silent - 読み込み中の表示に切り替えず，失敗してもエラーを出さずに今の表示を残す（ほかの人の保存を反映するとき）
   */
  const fetchMatches = useCallback(async (isStale: () => boolean = () => false, silent = false) => {
    // StrictMode では初回の effect が取得開始前にクリーンアップされるため、無駄なリクエストを送らない
    if (isStale()) return;
    const request = ++lastRequestRef.current;
    if (!silent) setLoading(true);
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
      // 休みが読めないまま反映すると，表示中の休みが消えて見える
      if (silent && !restsRes.ok) throw new Error('休みの取得に失敗しました');

      const matchesRaw: MatchRaw[] = await matchesRes.json();
      const playersData: EditPlayer[] = await playersRes.json();
      // 休みの JSON 読み込みを含め、state へ反映する前に全ての await を済ませる
      // （途中で破棄されたときに一部の state だけ古い応答で更新されるのを防ぐ）
      let restsData: { player_id: string; date: string; match_no: number }[] | null = null;
      if (restsRes.ok) restsData = await restsRes.json();
      if (isStale() || request < lastAppliedRef.current) return;
      lastAppliedRef.current = request;
      setPlayers(playersData);
      const playerMap = mapById(playersData);

      const filtered: MatchEditData[] = matchesRaw
        .filter((m) => m.match_no === Number(matchNo))
        .map((m) => ({
          ...m,
          player1: playerMap.get(m.player1_id) ?? null,
          player2: playerMap.get(m.player2_id) ?? null,
        }));
      latestMatchesRef.current = filtered;
      setMatches(filtered);

      // この試合番号の休み選手を反映する（休みが居ない場合は null）
      const rest = restsData?.find((r) => r.date === date && r.match_no === Number(matchNo));

      const pairing = savedPairing(filtered, rest?.player_id ?? null);
      const isOtherMatch = (base: PairingComposition) =>
        isReplacedMatch(base, pairing, matchesRaw, Number(matchNo));
      // 表示を始める前に届いた入力（前の試合を開いたままの人から）は，自分の入力ではないので知らせない
      const shown = lastPairingRef.current;
      const pairingEntry = store.getSnapshot().entries.get(PAIRING_KEY);
      const losesPairing =
        shown !== null &&
        pairingEntry !== undefined &&
        isDirtyEntry(pairingEntry) &&
        isOtherMatch(pairingEntry.base as PairingComposition);
      if (store.setSaved(toSavedValues(filtered, pairing)) && !losesPairing) reportMatchChanged();
      if (losesPairing || (hasLostResultRef.current && shown !== null && isOtherMatch(shown))) {
        reportMatchReplaced();
      }
      if (filtered.length > 0) lastPairingRef.current = pairing;
      if (!silent) {
        setEditingRest(false);
        setRestSearch('');
      }
    } catch (e) {
      if (isStale()) return;
      if (silent) {
        console.error('Failed to refresh matches:', e);
        return;
      }
      setError(e instanceof Error ? e.message : 'エラーが発生しました');
    } finally {
      if (!isStale() && !silent) setLoading(false);
    }
  }, [date, matchNo, store, reportMatchChanged, reportMatchReplaced]);

  // 保存後の再取得（savePairing）と共有する取得処理のため、effect 内で同期的に setState しないよう
  // マイクロタスクへ逃がす（SPEC_01「取得（共通フック useAsyncResource）」と同じ方針）
  // クリーンアップ後に返った応答は破棄する（選手編集ページの初回取得と同じ方針）
  useEffect(() => {
    let ignore = false;
    lastPairingRef.current = null;
    void Promise.resolve().then(() => fetchMatches(() => ignore));
    return () => {
      ignore = true;
    };
  }, [fetchMatches]);

  useRealtimeRefresh(MATCH_EDIT_TABLES, () => {
    void fetchMatches(undefined, true);
  });

  // ── 変更検知 ──

  // ほかの人の入力途中の内容も含む（画面に出ている内容をまとめて保存するため）
  const hasResultChanges = useCallback(
    () => [...snapshot.entries].some(([key, entry]) => isResultKey(key) && isDirtyEntry(entry)),
    [snapshot],
  );

  const hasPairingChanges = useCallback(() => {
    const entry = snapshot.entries.get(PAIRING_KEY);
    return entry !== undefined && isDirtyEntry(entry);
  }, [snapshot]);

  const hasChanges = useCallback(() => {
    return editMode === 'result' ? hasResultChanges() : hasPairingChanges();
  }, [editMode, hasResultChanges, hasPairingChanges]);

  /**
   * この画面を離れる・モードを切り替えるときに，保存するか破棄するかを尋ねる変更があるか．
   * ほかの人が入力途中の内容は，その人の画面に残っているので尋ねない
   */
  const isKeyOfMode = editMode === 'result' ? isResultKey : isPairingKey;
  const hasOwnChanges = () => form.hasDiscardable(isKeyOfMode);

  // ── 結果編集 ──

  const updateEdit = (id: string, field: keyof ResultEditState, value: string | null) => {
    const match = matches.find((m) => m.id === id);
    if (!match) return;
    form.setValue(resultKey(match, field), value);
    setSaved(false);
  };

  /**
   * 結果の編集を保存する（変わっている欄だけ）．ほかの人が同じ欄を先に別の値で保存していたら，
   * 1 件も保存せずにぶつかった欄を知らせる．もう一度呼ぶと今の入力で保存する
   * @returns 保存に成功したら true。失敗・衝突・送信中の再呼び出しは false
   */
  const saveResults = async (options: MatchEditSaveOptions = {}): Promise<boolean> => {
    if (matchReplacedRef.current || !beginSubmit()) return false;
    setError(null);
    clearMatchChanged();
    try {
      const keys = new Set(
        matches.flatMap((m) => RESULT_FIELDS.map((field) => resultKey(m, field))),
      );
      const submitted = store.collectDirty().filter(({ key }) => keys.has(key));
      const changes = toResultChanges(matches, submitted, store.expectedValue);

      if (changes.some(({ set }) => typeof set.cardDiff === 'number' && set.cardDiff > MAX_CARD_DIFF)) {
        setError(`枚数差は0〜${MAX_CARD_DIFF}の整数で入力してください`);
        endSubmit();
        return false;
      }

      if (changes.length > 0) {
        const res = await apiFetch('/api/matches/results', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ changes }),
        });
        if (res.status === 409) {
          await reportResultConflicts(res);
          endSubmit();
          return false;
        }
        if (!res.ok) throw new Error(await readApiErrorMessage(res, '保存に失敗しました'));
      }
      store.markSaved(submitted);
      setSaved(true);
      if (!options.keepSavingOnSuccess) endSubmit();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました');
      endSubmit();
      return false;
    }
  };

  /** 結果の保存が止まった理由（ぶつかった欄と保存済みの値）を画面に出し，最新の内容を取り直す */
  const reportResultConflicts = async (res: Response) => {
    const body = (await res.json()) as { conflicts?: ResultConflict[] };
    const current = new Map<string, unknown>();
    for (const conflict of body.conflicts ?? []) {
      const match = matches.find((m) => m.id === conflict.id);
      if (!match || conflict.field === 'match' || conflict.field === 'players') {
        reportMatchChanged();
        continue;
      }
      const value = conflict.current ?? null;
      const isText = conflict.field === 'cardDiff' || conflict.field === 'note';
      current.set(resultKey(match, conflict.field), isText ? String(value ?? '') : value);
    }
    store.markConflicts(current);
    await fetchMatches(undefined, true);
  };

  // ── 対戦編集: 選手入れ替え ──

  /** 今の組み合わせを読み，変更した組み合わせを自分の入力として反映する（対象が無くなっていたら何もしない） */
  const updateComposition = (change: (current: PairingComposition) => PairingComposition | null) => {
    const latest = store.getSnapshot();
    const current = readPairing(latest);
    const next = change(current);
    if (!next || isSameValue(next, current)) return;
    // 編集の途中でほかの人が保存していても，変更を全部元に戻したら「変えていない」に戻す
    if (isSameValue(next, latest.saved.get(PAIRING_KEY))) store.revert(PAIRING_KEY);
    else form.setValue(PAIRING_KEY, next);
    setSaved(false);
  };

  const swapPairingPlayers = (
    srcMatchId: string,
    srcPosition: 'player1' | 'player2',
    dstMatchId: string,
    dstPosition: 'player1' | 'player2',
  ) => {
    updateComposition((current) =>
      swapPairPlayers(
        current,
        { id: srcMatchId, position: srcPosition },
        { id: dstMatchId, position: dstPosition },
      ),
    );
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
    updateComposition((current) =>
      findPair(current, matchId) ? { ...current, deleted: [...current.deleted, matchId].sort() } : null,
    );
    setPairingSelection(null);
  };

  const undoDeletePair = (matchId: string) => {
    updateComposition((current) => ({
      ...current,
      deleted: current.deleted.filter((id) => id !== matchId),
    }));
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
    return availablePlayers.filter(createPlayerKeywordMatcher(addPairSearch));
  }, [availablePlayers, addPairSearch]);

  const selectAddPairPlayer = (playerId: string) => {
    if (addPairSelection.includes(playerId)) {
      setAddPairSelection(addPairSelection.filter((id) => id !== playerId));
      return;
    }
    // 選んでいる間に，ほかの人が別のペアに入れた選手は選び直してもらう
    const picked = addPairSelection.filter((id) => !usedPlayerIds.has(id));
    if (picked.length >= 2 || usedPlayerIds.has(playerId)) return;

    const next = [...picked, playerId];
    if (next.length === 2) {
      updateComposition((current) => ({ ...current, added: [...current.added, [next[0], next[1]]] }));
      setAddPairSelection([]);
      setAddPairSearch('');
      setAddingPair(false);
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
    updateComposition((current) => ({ ...current, added: current.added.filter((_, i) => i !== index) }));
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
    // 選んでいる間に，ほかの人が別のペアに入れた選手には変えない（候補の一覧からは消えている）
    if (!usedPlayerIds.has(replaceCandidate)) {
      updateComposition((current) => replacePairPlayer(current, matchId, position, replaceCandidate));
    }
    setReplacingPlayer(null);
    setReplaceSearch('');
    setReplaceCandidate(null);
  };

  const replaceSearchResults = useMemo(() => {
    if (!replacingPlayer) return [];
    const matchesKeyword = createPlayerKeywordMatcher(replaceSearch.trim());
    return availablePlayers.filter(matchesKeyword);
  }, [replacingPlayer, replaceSearch, availablePlayers]);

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
    updateComposition((current) => ({ ...current, rest: playerId }));
    setEditingRest(false);
    setRestSearch('');
  };

  /** 休みを解除する（対戦に戻せるよう usedPlayerIds からも外れる） */
  const clearRest = () => {
    updateComposition((current) => ({ ...current, rest: null }));
    setEditingRest(false);
    setRestSearch('');
  };

  // 休み候補は「削除されておらず、現在ペア・他の休みに使われていない選手」から選ぶ
  const restSearchResults = useMemo(() => {
    const matchesKeyword = createPlayerKeywordMatcher(restSearch.trim());
    return availablePlayers.filter(matchesKeyword);
  }, [restSearch, availablePlayers]);

  /** 試合が丸ごと消える経路で休みレコードのオーファン化を防ぐ */
  const deleteRestForMatch = async () => {
    const res = await apiFetch('/api/match-rests', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, matchNo: Number(matchNo) }),
    });
    if (!res.ok) throw new Error(await readApiErrorMessage(res, '休みの削除に失敗しました'));
  };

  /** 削除後に試合番号を詰める */
  const closeMatchNumberGap = () =>
    apiFetch('/api/matches/shift', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date }),
    });

  // ── 対戦編集: 保存 ──

  /**
   * 対戦の編集（削除・入れ替え・追加・休み）を保存する．途中まで保存された状態を残さないよう，1 回の API で送る．
   * 編集を始めた後にほかの人が組み合わせ・休みを保存していたら，保存せずに知らせる
   * @returns 保存に成功したら true。失敗・衝突・送信中の再呼び出しは false
   */
  const savePairing = async (options: MatchEditSaveOptions = {}): Promise<boolean> => {
    if (matchReplacedRef.current || !beginSubmit()) return false;
    setError(null);
    clearMatchChanged();
    try {
      const submitted = store.collectDirty().filter(({ key }) => isPairingKey(key));
      if (submitted.length > 0) {
        const latest = store.getSnapshot();
        const savedNow = readSavedPairing(latest);
        const next = readPairing(latest);
        if (addsDuplicatePlayers(next, savedNow)) {
          throw new Error(EDIT_CONFLICT_MESSAGES.duplicatePlayers);
        }
        const expected = store.expectedValue(PAIRING_KEY) as PairingComposition;
        const res = await apiFetch('/api/matches/pairings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date,
            matchNo: Number(matchNo),
            expected: { pairs: expected.pairs, restPlayerId: expected.rest },
            ...toPairingChanges(next, savedNow),
          }),
        });
        if (res.status === 409) {
          const body = (await res.json()) as {
            current: { pairs: Record<string, [string, string]>; restPlayerId: string | null };
          };
          const { pairs, restPlayerId: rest } = body.current;
          const current = parsePairing({ pairs, deleted: [], added: [], rest }) ?? EMPTY_PAIRING;
          const base = store.getSnapshot().entries.get(PAIRING_KEY)?.base as PairingComposition | undefined;
          if (base && !isSameMatch(base, current)) reportMatchReplaced();
          else store.markConflicts(new Map([[PAIRING_KEY, current]]));
          await fetchMatches(undefined, true);
          endSubmit();
          if (matchReplacedRef.current) return false;
          // 共有していた同じ内容を，ほかの人がひと足先に保存していた（取り直しで入力が片付いた）
          const isAlreadySaved = !store.getSnapshot().entries.has(PAIRING_KEY);
          if (isAlreadySaved) setSaved(true);
          return isAlreadySaved;
        }
        if (!res.ok) throw new Error(await readApiErrorMessage(res, '保存に失敗しました'));
        store.markSaved(submitted);

        // 全ペア削除で試合が空になった場合は番号を詰める（休みは API が一緒に消す）
        if (hasNoPairs(next)) await closeMatchNumberGap();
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
    clearMatchChanged();
  };

  const discardAndSwitchMode = (target: 'result' | 'pairing') => {
    // ほかの人が入力途中の内容は消さない
    form.discard(isKeyOfMode);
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

  // ── 共同編集の表示 ──

  const findMatch = (matchId: string) => matches.find((m) => m.id === matchId);

  /** 保存がぶつかった欄の，今の保存済みの内容（ぶつかっていなければ null） */
  const resultConflictLabel = (matchId: string, field: ResultField): string | null => {
    const match = findMatch(matchId);
    const key = match && resultKey(match, field);
    if (!key || !snapshot.conflicts.has(key)) return null;
    const value = snapshot.conflicts.get(key);
    if (value === null || value === '') return field === 'note' ? '（空欄）' : '未記録';
    return field === 'winnerId' ? `勝者 ${playerName(String(value))}` : String(value);
  };

  const pairingConflict = snapshot.conflicts.get(PAIRING_KEY) as PairingComposition | undefined;
  const pairingConflictLabel = pairingConflict
    ? [
        Object.values(pairingConflict.pairs)
          .map(([player1Id, player2Id]) => `${playerName(player1Id)} vs ${playerName(player2Id)}`)
          .join('，') || 'ペアなし',
        pairingConflict.rest ? `休み: ${playerName(pairingConflict.rest)}` : '休みなし',
      ].join('／')
    : null;

  const hasConflict = [...snapshot.conflicts.keys()].some(isKeyOfMode);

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
    hasOwnChanges,
    /** ほかの人の保存とぶつかった・入力途中の対戦が変わったことの知らせ（無ければ null） */
    notice:
      [
        hasConflict ? EDIT_CONFLICT_MESSAGES.notSaved : null,
        matchChanged ? EDIT_CONFLICT_MESSAGES.matchChanged : null,
        form.overwrittenNotice,
      ]
        .filter((message) => message !== null)
        .join('。') || null,
    /** 編集していた試合が別の試合に替わったか（true なら，知らせだけを出して編集させない） */
    matchReplaced,
    /** matchReplaced のときに出す知らせ */
    matchReplacedMessage: replacedOnDelete
      ? EDIT_CONFLICT_MESSAGES.matchReplacedOnDelete
      : EDIT_CONFLICT_MESSAGES.matchReplaced,
    playerName,
    isDeletedPlayer,

    // 結果編集
    edits,
    updateEdit,
    saveResults,
    resultConflictLabel,
    resultTypingLabel: (matchId: string, field: ResultField): string | null => {
      const match = findMatch(matchId);
      return match ? form.typingLabel(resultKey(match, field)) : null;
    },
    resultCompositionHandlers: (matchId: string, field: ResultField): CompositionHandlers | undefined => {
      const match = findMatch(matchId);
      return match && form.compositionHandlers(resultKey(match, field));
    },

    // 対戦編集
    pairingConflictLabel,
    pairingTypingLabel: form.typingLabel(PAIRING_KEY),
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
    /** 今のモードの，自分の入力途中の内容を捨てる */
    discardChanges: () => form.discard(isKeyOfMode),

    // 保存済みの内容を読み直す（団体戦の変更を別の API で保存した後に使う．未保存の編集は残る）
    reload: (silent = false) => fetchMatches(undefined, silent),

    /**
     * 試合を丸ごと削除する．確認を開いた後に対戦が替わっていたら，何も書き込まずに知らせる
     * 成功時は呼び出し側が画面遷移するため保存中状態を解除しない（遷移完了までの再送信を防ぐ）
     * @param confirmedIds - 確認を開いた時点の対戦の ID
     * @returns 削除に成功したら true。失敗・中止・送信中の再呼び出しは false（呼び出し側は遷移しない）
     */
    deleteMatch: async (confirmedIds: readonly string[]): Promise<boolean> => {
      if (matchReplacedRef.current || !beginSubmit()) return false;
      setError(null);
      try {
        // 休みの削除は試合番号で指すため，変更の通知がまだ画面に届いていないと別の試合の休みを消しうる．
        // 送信の直前に取り直してから照らし合わせる
        const lastRequest = lastRequestRef.current;
        await fetchMatches(undefined, true);
        if (lastAppliedRef.current <= lastRequest) throw new Error(EDIT_CONFLICT_MESSAGES.deleteCheckFailed);

        const targets = latestMatchesRef.current;
        const targetIds = new Set(targets.map((m) => m.id));
        const expectedIds = confirmedIds.filter((id) => targetIds.has(id) || !ownDeletedIdsRef.current.has(id));
        const remaining = targets.filter((m) => confirmedIds.includes(m.id));
        // 前回の削除で対戦は消し終えていて，休みの削除と番号詰めだけが残っている
        const onlyCleanupLeft = targets.length === 0 && expectedIds.length === 0;
        if (matchReplacedRef.current || (remaining.length === 0 && !onlyCleanupLeft)) {
          setReplacedOnDelete(true);
          reportMatchReplaced();
          endSubmit();
          return false;
        }
        if (remaining.length !== targets.length || remaining.length !== expectedIds.length) {
          throw new Error(EDIT_CONFLICT_MESSAGES.matchChangedOnDelete);
        }

        for (const match of targets) {
          // 応答が届かなくても消えていることがあるため，送る前に控え，エラーが返ったら（消えていないので）外す
          ownDeletedIdsRef.current.add(match.id);
          const res = await apiFetch(`/api/matches/${match.id}`, { method: 'DELETE' });
          if (!res.ok) {
            ownDeletedIdsRef.current.delete(match.id);
            const data = await res.json();
            throw new Error(data.error || '削除に失敗しました');
          }
        }
        // 試合を丸ごと消すため、休みレコードも合わせて削除する（オーファン化・誤紐付けを防ぐ）
        await deleteRestForMatch();
        // 削除後に試合番号を詰める
        await closeMatchNumberGap();
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : '削除に失敗しました');
        endSubmit();
        return false;
      }
    },
  };
}

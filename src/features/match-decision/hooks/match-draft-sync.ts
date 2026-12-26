import { playersApiPath } from '@/constants/api';
import {
  MATCH_DRAFT_API_PATH,
  MATCH_DRAFT_COMMIT_API_PATH,
  MATCH_DRAFT_CONFLICT_JITTER_MS,
  MATCH_DRAFT_DELAYED_NOTICE_MS,
  MATCH_DRAFT_MAX_CONFLICT_RETRIES,
  MATCH_DRAFT_MESSAGES,
  MATCH_DRAFT_REQUEST_TIMEOUT_MS,
  MATCH_DRAFT_RETRY_BASE_MS,
  MATCH_DRAFT_RETRY_MAX_MS,
} from '@/constants/match-draft';
import { ORG_ID_HEADER } from '@/constants/org';
import { readApiErrorMessage } from '@/lib/api/client';

import { applyDraftAction, countLostPairs, type DraftAction } from '../utils/draft-actions';
import {
  currentDraft,
  draftAfterCommit,
  draftPlayerIds,
  emptyDraft,
  hydrateDraft,
  isSameDraft,
  latestDate,
  normalizeDraft,
  parseDraft,
  type DraftState,
} from '../utils/draft-state';
import type { Pairing } from '../utils/pairing-text';
import { toMatchPlayer, type MatchPlayer, type PlayerWithGrade } from '../utils/types';

/** 下書きの共有の状態（変わるたびに新しいオブジェクトになる） */
export type MatchDraftSnapshot = {
  /** 選手の一覧（取得前は null） */
  players: MatchPlayer[] | null;
  /** 表示する下書き．サーバーの最新に，まだ送れていない自分の操作を適用したもの（取得前は null） */
  draft: DraftState | null;
  /** サーバーの下書きが対象とする日（下書きが無い・取得前は null） */
  rowDate: string | null;
  /** まだサーバーに届いていない操作があるか */
  hasPending: boolean;
  /** 届いていない操作がしばらく残っているか */
  delayed: boolean;
  /** 今の画面が知らない新しい形式の下書きか（読み書きできない） */
  unsupported: boolean;
  /** 取得できないときのメッセージ（自動で再試行する） */
  loadError: string | null;
  /** 操作を反映できなかったときのメッセージ */
  error: string | null;
  /** この画面で保存した直後の対戦（この画面で次の操作を始めるまで．他の人の操作では消さない） */
  lastCommit: CommittedMatch | null;
  /**
   * この画面の保存をきっかけに，手元の対戦履歴が古くなった（おそれがある）と分かった回数．
   * lastCommit と違い，次の操作では戻らない（増えたら履歴を取り直す）
   */
  historyRevision: number;
};

/** 保存した対戦．matchNo は保存の応答を読めなかったとき null */
export type CommittedMatch = {
  date: string;
  matchNo: number | null;
  /** 保存した組み合わせ（手元の内容が保存された内容と同じだと確かめられたときだけ） */
  pairing?: Pairing;
};

/** 確定の結果 */
export type CommitResult = { ok: true } | { ok: false; message: string };

type SaveResult =
  | { type: 'saved'; version: number; updatedAt: string }
  | { type: 'conflict'; row: DraftRow }
  | { type: 'rejected'; message: string }
  | { type: 'unreachable' };

/** API が返す下書きの行（下書きがまだ無ければ version は 0） */
type DraftRow = { version: number; date: string | null; state: unknown; updatedAt: string | null };

/** サーバーにあると分かっている下書き */
type ConfirmedDraft = { version: number; date: string | null; draft: DraftState; updatedAt: string | null };

export type MatchDraftSync = ReturnType<typeof createMatchDraftSync>;

/**
 * かるた会の下書きを画面とサーバーで同期する（React に依存しない．useMatchDraft から使う）．
 *
 * 操作はすぐ表示に反映し（表示 = サーバーの最新 + 送れていない操作），1 本の通信で順に送る．
 * 他の人が先に書いていたら（409），返ってきた最新に同じ操作を適用し直して送り直す
 * @param orgId - かるた会 ID．画面を離れた後も残りを送り終えるまで動くため，apiFetch（今開いている
 *   かるた会を使う）ではなく，作ったときのかるた会に固定して送る（別の会へ移った直後に，
 *   前の会の下書きを新しい会へ書き込まないため）
 */
export function createMatchDraftSync(orgId: string) {
  let players: MatchPlayer[] | null = null;
  let playersFailed = false;
  /** 選手一覧を取り直しても見つからなかった（削除された）選手．何度も取り直さないために覚える */
  const missingPlayerIds = new Set<string>();

  let confirmed: ConfirmedDraft | null = null;
  let draftFailed = false;
  let unsupported = false;
  /** 操作を適用する土台（サーバーの下書き．前の日のものなら空） */
  let base: DraftState | null = null;
  let today: string | null = null;

  let pending: DraftAction[] = [];
  /** 応答が届かず，書き込めたか分からない送信 */
  let uncertain: { version: number; draft: DraftState; actions: DraftAction[] } | null = null;
  /** 書き込み（保存・確定）の最中か */
  let busy = false;
  let error: string | null = null;
  let delayed = false;
  let lastCommit: CommittedMatch | null = null;
  let historyRevision = 0;
  /** 通知で知った最新の version */
  let notifiedVersion = 0;

  let stopped = true;
  let retryCount = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let delayedTimer: ReturnType<typeof setTimeout> | null = null;

  const listeners = new Set<() => void>();
  let snapshot: MatchDraftSnapshot = buildSnapshot();

  // ── 表示の状態 ──

  function buildSnapshot(): MatchDraftSnapshot {
    return {
      players,
      draft: base && players ? replay(base, pending, players).draft : null,
      rowDate: confirmed?.date ?? null,
      hasPending: pending.length > 0,
      delayed,
      unsupported,
      loadError: playersFailed && !players
        ? MATCH_DRAFT_MESSAGES.playersLoadFailed
        : draftFailed && !confirmed
          ? MATCH_DRAFT_MESSAGES.loadFailed
          : null,
      error,
      lastCommit,
      historyRevision,
    };
  }

  function emit(): void {
    updateDelayedTimer();
    snapshot = buildSnapshot();
    for (const listener of listeners) listener();
  }

  function updateDelayedTimer(): void {
    if (pending.length === 0) {
      if (delayedTimer) clearTimeout(delayedTimer);
      delayedTimer = null;
      delayed = false;
    } else if (!delayedTimer && !delayed) {
      delayedTimer = setTimeout(() => {
        delayedTimer = null;
        delayed = pending.length > 0;
        emit();
      }, MATCH_DRAFT_DELAYED_NOTICE_MS);
    }
  }

  // ── 通信 ──

  async function request(path: string, init: RequestInit = {}): Promise<Response | null> {
    try {
      return await fetch(path, {
        cache: 'no-store',
        signal: AbortSignal.timeout(MATCH_DRAFT_REQUEST_TIMEOUT_MS),
        ...init,
        headers: { 'Content-Type': 'application/json', [ORG_ID_HEADER]: orgId },
      });
    } catch {
      return null;
    }
  }

  async function putDraft(version: number, date: string, draft: DraftState): Promise<SaveResult> {
    const res = await request(MATCH_DRAFT_API_PATH, {
      method: 'PUT',
      body: JSON.stringify({ expectedVersion: version, date, state: draft }),
    });
    if (!res || res.status >= 500) return { type: 'unreachable' };
    if (res.status === 409) {
      const row = await readJson<DraftRow>(res);
      return row ? { type: 'conflict', row } : { type: 'unreachable' };
    }
    if (!res.ok) {
      return { type: 'rejected', message: await readApiErrorMessage(res, MATCH_DRAFT_MESSAGES.rejected) };
    }
    const body = await readJson<{ version: number; updatedAt: string }>(res);
    return body ? { type: 'saved', ...body } : { type: 'unreachable' };
  }

  // ── サーバーの下書きの受け取り ──

  /** サーバーから受け取った下書きを取り込む（手元より古い応答は捨てる） */
  function acceptRow(row: DraftRow): void {
    if (confirmed && row.version < confirmed.version) return;

    let draft = emptyDraft();
    if (row.state !== null) {
      const parsed = parseDraft(row.state);
      unsupported = !parsed.ok && parsed.reason === 'unsupported';
      if (parsed.ok) {
        draft = parsed.draft;
      } else if (unsupported) {
        // 新しい画面が書いた内容を古い画面で上書きしない（デプロイ直後に開いたままの画面）
        pending = [];
      } else {
        console.error('Invalid match draft was ignored:', row.state);
      }
    }

    // 応答が届かなかった送信が実は書き込めていたら，同じ操作をもう一度適用しない
    if (uncertain && row.version === uncertain.version + 1 && isSameDraft(draft, uncertain.draft)) {
      const { actions } = uncertain;
      pending = pending.filter((action) => !actions.includes(action));
    }
    if (uncertain && row.version > uncertain.version) uncertain = null;

    confirmed = { version: row.version, date: row.date, draft, updatedAt: row.updatedAt };
    draftFailed = false;
    updateBase();
  }

  function updateBase(): void {
    if (confirmed) base = currentDraft(confirmed, today);
  }

  /** @returns 取得できたか */
  async function fetchDraft(): Promise<boolean> {
    const res = await request(MATCH_DRAFT_API_PATH);
    const row = res?.ok ? await readJson<DraftRow>(res) : null;
    if (row) {
      retryCount = 0;
      acceptRow(row);
      void refreshUnknownPlayers();
    } else {
      draftFailed = true;
      // 通知を受けての取り直しに失敗したときも再試行する（次の通知まで古い下書きを出し続けないため）
      scheduleRetry();
    }
    emit();
    return row !== null;
  }

  async function fetchPlayers(): Promise<boolean> {
    const res = await request(playersApiPath());
    const data = res?.ok ? await readJson<PlayerWithGrade[]>(res) : null;
    playersFailed = !data;
    if (data) players = data.map(toMatchPlayer);
    else if (!players) scheduleRetry();
    emit();
    return data !== null;
  }

  /**
   * 下書きに手元の一覧に無い選手がいれば，一覧を取り直す（他の人が今登録した選手のことがある）．
   * 取り直さずに書くと，その選手の参加・ペアを「削除された選手」として消してしまう
   * @returns 確かめられたか（取り直しに失敗したら false）
   */
  async function refreshUnknownPlayers(): Promise<boolean> {
    if (!base || !players || findUnknownPlayers(base, players).length === 0) return true;
    if (!(await fetchPlayers())) return false;
    for (const id of findUnknownPlayers(base, players)) missingPlayerIds.add(id);
    return true;
  }

  function findUnknownPlayers(draft: DraftState, known: MatchPlayer[]): string[] {
    const ids = new Set(known.map((p) => p.id));
    return draftPlayerIds(draft).filter((id) => !ids.has(id) && !missingPlayerIds.has(id));
  }

  // ── 操作の送信 ──

  /** 届いていない操作を，最新の下書きに適用しながら順に送る（同時に 1 本だけ） */
  async function flush(): Promise<void> {
    if (busy || !confirmed || !players) return;
    busy = true;
    let conflicts = 0;
    try {
      while (pending.length > 0 && !unsupported) {
        if (!(await refreshUnknownPlayers())) {
          scheduleRetry();
          return;
        }
        const sending = [...pending];
        const { draft, dropped } = replay(base!, sending, players);
        if (dropped.length > 0) {
          pending = pending.filter((action) => !dropped.includes(action));
          error = MATCH_DRAFT_MESSAGES.dropped;
          emit();
          continue;
        }
        const settle = () => {
          pending = pending.filter((action) => !sending.includes(action));
        };
        if (isSameDraft(draft, normalize(base!, players))) {
          // 他の人が同じことを先にした
          settle();
          emit();
          continue;
        }

        const version: number = confirmed.version;
        const date: string = latestDate(confirmed.date, today!);
        const result = await putDraft(version, date, draft);
        if (result.type === 'saved') {
          retryCount = 0;
          conflicts = 0;
          settle();
          // 送信中に届いた取得の結果のほうが新しければ，そちらを残す
          if (result.version > confirmed.version) {
            uncertain = null;
            confirmed = { version: result.version, date, draft, updatedAt: result.updatedAt };
            updateBase();
          }
          emit();
        } else if (result.type === 'conflict') {
          acceptRow(result.row);
          conflicts += 1;
          if (conflicts > MATCH_DRAFT_MAX_CONFLICT_RETRIES) {
            settle();
            error = MATCH_DRAFT_MESSAGES.dropped;
            conflicts = 0;
          }
          emit();
          if (conflicts > 1) await sleep(Math.random() * conflicts * MATCH_DRAFT_CONFLICT_JITTER_MS);
        } else if (result.type === 'rejected') {
          pending = [];
          error = result.message;
          emit();
        } else {
          uncertain = { version, draft, actions: sending };
          scheduleRetry();
          return;
        }
      }
    } finally {
      busy = false;
    }
    catchUp();
  }

  /** 書き込みの最中に届いた通知のほうが新しければ取り直す */
  function catchUp(): void {
    if (confirmed && notifiedVersion > confirmed.version) void fetchDraft();
  }

  function scheduleRetry(): void {
    if (stopped || retryTimer) return;
    const delay = Math.min(MATCH_DRAFT_RETRY_BASE_MS * 2 ** retryCount, MATCH_DRAFT_RETRY_MAX_MS);
    retryCount += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      resync();
    }, delay);
  }

  /** 取りこぼしを補う（初回・再接続・画面に戻ったとき・再試行）．届いていない操作があれば送る */
  function resync(): void {
    if (stopped) return;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    if (!players) void fetchPlayers();
    // 送信すると，手元が古ければ 409 で最新が返るため，取り直しを兼ねる
    if (pending.length > 0 && confirmed) void flush();
    else if (!busy) void fetchDraft();
  }

  // ── 確定 ──

  /**
   * 今の下書きを対戦として保存する
   * @param date - 記録する日付（画面に表示している日付）
   */
  async function commit(date: string): Promise<CommitResult> {
    if (busy || pending.length > 0 || !confirmed || !players || !base) {
      return { ok: false, message: MATCH_DRAFT_MESSAGES.delayed };
    }
    const committing = normalize(base, players);
    if (committing.pairs.length === 0) return { ok: false, message: MATCH_DRAFT_MESSAGES.noPairs };
    const { version } = confirmed;
    // 応答を待つ間に選手一覧が変わっても，保存した組み合わせから選手が抜けないよう，保存の時点の一覧を持っておく
    const committingPlayers = players;
    busy = true;
    lastCommit = null;
    try {
      const res = await request(MATCH_DRAFT_COMMIT_API_PATH, {
        method: 'POST',
        body: JSON.stringify({ expectedVersion: version, date }),
      });
      // 保存できたのに応答だけが失われることがある．そのまま「もう一度保存」と案内すると，
      // 組み直した対戦を次の試合として二重に保存させてしまうため，下書きを取り直して確かめる
      if (!res || res.status >= 500) {
        const fetched = await fetchDraft();
        // 下書きが進んでいなければ保存されていない．進んでいるか確かめられなければ，保存されたものとして履歴を取り直させる
        if (!fetched || confirmed.version > version) historyRevision += 1;
        if (isCommitted(committing)) return { ok: false, message: MATCH_DRAFT_MESSAGES.alreadySaved };
      }
      if (!res) return { ok: false, message: MATCH_DRAFT_MESSAGES.saveConnectionFailed };
      if (res.ok) {
        historyRevision += 1;
        const row = await readJson<DraftRow & { matchNo?: unknown }>(res);
        const pairing = row ? savedPairing(committing, row.state, committingPlayers) : null;
        lastCommit = {
          date,
          matchNo: typeof row?.matchNo === 'number' ? row.matchNo : null,
          ...(pairing ? { pairing } : {}),
        };
        // 保存はできているため，応答を読めなくても成功として扱い，下書きは取り直す
        if (row) acceptRow(row);
        else await fetchDraft();
        return { ok: true };
      }
      if (res.status === 409) {
        // 他の人が保存したのか，下書きを変えただけかは見分けきれない（保存した後に次の試合を決め始めていることがある）
        historyRevision += 1;
        await fetchDraft();
        return {
          ok: false,
          message: isCommitted(committing)
            ? MATCH_DRAFT_MESSAGES.alreadySaved
            : MATCH_DRAFT_MESSAGES.changedByOthers,
        };
      }
      return { ok: false, message: await readApiErrorMessage(res, MATCH_DRAFT_MESSAGES.saveFailed) };
    } finally {
      busy = false;
      emit();
      if (pending.length > 0) void flush();
      else catchUp();
    }
  }

  /** 確定しようとした組み合わせが，今の下書きで確定済みになっているか */
  function isCommitted(committing: DraftState): boolean {
    if (!base || base.pairs.length > 0) return false;
    const pairing = committing.pairs.map(({ p1, p2 }) => ({ p1, p2 }));
    return JSON.stringify(base.previousPairing?.map(({ p1, p2 }) => ({ p1, p2 }))) === JSON.stringify(pairing);
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,

    start(): void {
      stopped = false;
      resync();
    },
    /** 新しい再試行はしない（送信中のものと，その間に溜まった操作は送り終える） */
    stop(): void {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
    },

    setToday(date: string | null): void {
      if (date === today) return;
      today = date;
      updateBase();
      emit();
    },

    /**
     * 操作を受け付けて表示に反映し，送る
     * @returns 受け付けたか（取得前・対象が無い・すでにその状態のときは受け付けない）
     */
    dispatch(action: DraftAction): boolean {
      const { draft } = snapshot;
      lastCommit = null;
      // 選手の一覧が無いまま書くと，全員を「削除された選手」として消してしまうため，取得前は受け付けない
      if (!draft || !players || today === null || unsupported) {
        emit();
        return false;
      }
      const next = applyDraftAction(draft, action, players);
      const accepted = next !== null && next !== draft;
      if (accepted) pending = [...pending, action];
      error = null;
      emit();
      if (accepted) void flush();
      return accepted;
    },

    /** 保存した直後の表示を消す（下書きをまだ変えない操作を始めたとき） */
    clearLastCommit(): void {
      if (!lastCommit) return;
      lastCommit = null;
      emit();
    },

    /** 操作を今の下書きに適用すると消えるペアの数 */
    countLostPairs(action: DraftAction): number {
      const { draft } = snapshot;
      return draft && players ? countLostPairs(draft, action, players) : 0;
    },

    commit,
    resync,

    /** 他の端末が下書きを書き換えた通知（自分の書き込みの通知も届く） */
    notifyVersion(version: number): void {
      notifiedVersion = Math.max(notifiedVersion, version);
      if (!busy) catchUp();
    },
    refreshPlayers: () => {
      void fetchPlayers();
    },
  };
}

/** 操作を順に適用する．対象が変わっていて適用できない操作は飛ばして dropped に入れる */
function replay(base: DraftState, actions: DraftAction[], players: MatchPlayer[]) {
  const dropped: DraftAction[] = [];
  const draft = actions.reduce((current, action) => {
    const next = applyDraftAction(current, action, players);
    if (next === null) dropped.push(action);
    return next ?? current;
  }, normalize(base, players));
  return { draft, dropped };
}

/**
 * 保存した組み合わせを手元の内容から作る．
 * サーバーは保存の時点の選手一覧で下書きを整えてから保存するため，手元と違う内容になることがある（休みの選手が
 * 直前に削除された等）．応答の「次の下書き」が手元から作ったものと違えば，誤った組み合わせを伝えないよう null を返す
 * @param nextState - 保存の応答に入っている次の下書き
 */
function savedPairing(committing: DraftState, nextState: unknown, players: MatchPlayer[]): Pairing | null {
  const next = parseDraft(nextState);
  if (!next.ok || !isSameDraft(next.draft, draftAfterCommit(committing))) return null;
  const { decidedPairs, teamGroups, restPlayer } = hydrateDraft(committing, players);
  return { pairs: decidedPairs, teamGroups: teamGroups ?? [], restPlayer };
}

function normalize(draft: DraftState, players: MatchPlayer[]): DraftState {
  return normalizeDraft(draft, new Set(players.map((p) => p.id)));
}

async function readJson<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

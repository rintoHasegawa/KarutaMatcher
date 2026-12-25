'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { apiFetch } from '@/lib/api/client';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { useSubmitGuard } from '@/hooks/use-submit-guard';

import type { MatchEditData, TeamMatch } from '../utils/types';

type UseTeamMatchEditParams = {
  date: string;
  matchNo: string;
  /** この試合の保存済みのペア（団体戦を変更するとき，画面で見ていた内容を API に伝える） */
  matches: MatchEditData[];
  /**
   * 団体戦を変更した後に対戦（ペアの team_match_id・左右）を読み直す
   * @param silent - 読み込み中の表示に切り替えない（切り替えると，入力途中の団体戦のフォームが画面ごと消える）
   */
  reloadMatches: (silent?: boolean) => Promise<void>;
};

/** 画面の内容が古いせいで失敗したかもしれない応答（今の内容を取り直す） */
const REFETCH_STATUSES: readonly number[] = [400, 404, 409];

/** 団体戦のチーム名・含めるペア */
export type TeamMatchInput = { team1Name: string; team2Name: string; matchIds: string[] };

/** 失敗の応答のうち，操作ごとに扱いを変えるもの */
type RunHandlers = {
  /** ほかの人が先に変えていた（409） */
  onConflict?: () => void;
  /** 操作しようとした団体戦がもう無い．true を返すと成功として扱う */
  onTeamGone?: () => boolean;
};

/**
 * 試合の編集画面の団体戦の操作（作成・変更・解除・ペアの左右の入れ替え）．
 * 対戦の編集（結果・組み合わせ）とは別に，操作ごとにすぐ保存する
 */
export function useTeamMatchEdit({ date, matchNo, matches, reloadMatches }: UseTeamMatchEditParams) {
  const [teamMatches, setTeamMatches] = useState<TeamMatch[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** 変更の保存が，ほかの人の変更とぶつかって止まるたびに新しくする（どの団体戦の知らせか） */
  const [updateConflict, setUpdateConflict] = useState<{ teamId: string } | null>(null);
  /** 自分が解除した（解除中の）団体戦．一覧から消えても，ほかの人の解除として知らせないため */
  const [ownDissolvedTeamIds, setOwnDissolvedTeamIds] = useState<readonly string[]>([]);
  /** 取得の番号と，画面に反映した最後の番号（遅れて届いた古い一覧で，今ある団体戦が消えたと扱わないため） */
  const lastRequestRef = useRef(0);
  const lastAppliedRef = useRef(0);
  const { submitting: busy, beginSubmit, endSubmit } = useSubmitGuard();

  /** @param silent - 失敗してもエラーを出さずに今の表示を残す（ほかの人の保存を反映するとき） */
  const fetchTeamMatches = useCallback(async (isStale: () => boolean = () => false, silent = false) => {
    const request = ++lastRequestRef.current;
    try {
      const res = await apiFetch(`/api/team-matches?date_from=${date}&date_to=${date}`);
      if (!res.ok) throw new Error(TEAM_MATCH_MESSAGES.fetchFailed);
      const data: unknown = await res.json();
      if (isStale() || request < lastAppliedRef.current) return;
      // 一覧以外の応答（想定外の形）は取得の失敗として扱う（空の一覧にすると，団体戦が解除されたように見える）
      if (!Array.isArray(data)) throw new Error(TEAM_MATCH_MESSAGES.fetchFailed);
      lastAppliedRef.current = request;
      setTeamMatches(data as TeamMatch[]);
    } catch (e) {
      if (isStale()) return;
      if (silent) {
        console.error('Failed to refresh team matches:', e);
        return;
      }
      setError(e instanceof TypeError ? TEAM_MATCH_MESSAGES.fetchFailed : e instanceof Error ? e.message : TEAM_MATCH_MESSAGES.fetchFailed);
    }
  }, [date]);

  // use-match-edit の初回取得と同じく，effect 内で同期的に setState しないようマイクロタスクへ逃がす
  useEffect(() => {
    let ignore = false;
    void Promise.resolve().then(() => fetchTeamMatches(() => ignore));
    return () => {
      ignore = true;
    };
  }, [fetchTeamMatches]);

  useRealtimeRefresh(['team_matches'], () => {
    void fetchTeamMatches(undefined, true);
  });

  /** API を呼び，成功したら団体戦と対戦を読み直す（失敗時はエラーを表示して false） */
  const run = async (
    request: () => Promise<Response>,
    fallbackMessage: string,
    { onConflict, onTeamGone }: RunHandlers = {},
  ): Promise<boolean> => {
    if (!beginSubmit()) return false;
    setError(null);
    try {
      const res = await request();
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // ほかの人が先に変えていた（409）・選んだペアや団体戦がもう無い（400・404）．理由を出したうえで，今の内容を見せる
        if (REFETCH_STATUSES.includes(res.status)) {
          await Promise.all([fetchTeamMatches(undefined, true), reloadMatches(true)]);
        }
        if (res.status === 409) onConflict?.();
        const isTeamGone = res.status === 404 && data.error === TEAM_MATCH_MESSAGES.notFound;
        if (isTeamGone && onTeamGone?.()) return true;
        throw new Error(data.error || fallbackMessage);
      }
      await Promise.all([fetchTeamMatches(), reloadMatches()]);
      return true;
    } catch (e) {
      setError(e instanceof TypeError ? fallbackMessage : e instanceof Error ? e.message : fallbackMessage);
      return false;
    } finally {
      endSubmit();
    }
  };

  const jsonRequest = (url: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown) =>
    apiFetch(url, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });

  /** もう無いと分かった団体戦を一覧から除く（取り直しに失敗しても，無い団体戦のフォームを残さない） */
  const dropTeamMatch = (id: string) => setTeamMatches((prev) => prev.filter((t) => t.id !== id));

  const createTeamMatch = (input: TeamMatchInput) =>
    run(
      () => jsonRequest('/api/team-matches', 'POST', { date, matchNo: Number(matchNo), ...input }),
      TEAM_MATCH_MESSAGES.createFailed,
    );

  const updateTeamMatch = (id: string, input: TeamMatchInput) => {
    // 含めるペアは丸ごと置き換えるため，見ていた内容から変わっていたら API が止める
    // （止めないと，ほかの人が加えたペアを外してしまう）
    const team = teamMatches.find((t) => t.id === id);
    const expected = team && {
      team1Name: team.team1_name,
      team2Name: team.team2_name,
      matchIds: matches.filter((m) => m.team_match_id === id).map((m) => m.id),
    };
    return run(
      () => jsonRequest(`/api/team-matches/${id}`, 'PUT', { ...input, expected }),
      TEAM_MATCH_MESSAGES.updateFailed,
      {
        onConflict: () => setUpdateConflict({ teamId: id }),
        onTeamGone: () => {
          dropTeamMatch(id);
          return false;
        },
      },
    );
  };

  /**
   * 団体戦が無くなる操作を行い，その間と成功した後，自分が解除した団体戦として覚える（失敗したら取り消す）．
   * 応答より先に，リアルタイムの取り直しで一覧から消えることがあるため，送る前に覚える
   * @param isDone - 操作の結果から，団体戦が無くなったかを判定する
   */
  const trackOwnDissolve = async <T,>(
    ids: readonly string[],
    operation: () => Promise<T>,
    isDone: (result: T) => boolean,
  ): Promise<T> => {
    if (ids.length === 0) return operation();
    setOwnDissolvedTeamIds((prev) => [...prev, ...ids]);
    let done = false;
    try {
      const result = await operation();
      done = isDone(result);
      return result;
    } finally {
      if (!done) setOwnDissolvedTeamIds((prev) => prev.filter((id) => !ids.includes(id)));
    }
  };

  const dissolveTeamMatch = (id: string) =>
    run(
      () =>
        trackOwnDissolve(
          [id],
          () => jsonRequest(`/api/team-matches/${id}`, 'DELETE'),
          (res) => res.ok || res.status === 404,
        ),
      TEAM_MATCH_MESSAGES.deleteFailed,
      {
        // ほかの人が先に解除していた．望んだとおりの状態なので，失敗として知らせない
        onTeamGone: () => {
          dropTeamMatch(id);
          return true;
        },
      },
    );

  /**
   * ペアの左右を入れ替える（どちらのチームの選手かを直す）．対戦時の級も一緒に入れ替える．
   * 勝者・枚数差は選手に付いているためそのまま
   */
  const swapSides = (match: MatchEditData) =>
    run(
      () => jsonRequest(`/api/matches/${match.id}`, 'PUT', { swap_sides: true }),
      TEAM_MATCH_MESSAGES.swapFailed,
    );

  const clearError = () => setError(null);

  return {
    teamMatches,
    busy,
    error,
    clearError,
    ownDissolvedTeamIds,
    trackOwnDissolve,
    updateConflict,
    createTeamMatch,
    updateTeamMatch,
    dissolveTeamMatch,
    swapSides,
  };
}

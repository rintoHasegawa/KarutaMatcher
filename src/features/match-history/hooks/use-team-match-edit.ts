'use client';

import { useCallback, useEffect, useState } from 'react';

import { apiFetch } from '@/lib/api/client';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { useSubmitGuard } from '@/hooks/use-submit-guard';

import type { MatchEditData, TeamMatch } from '../utils/types';

type UseTeamMatchEditParams = {
  date: string;
  matchNo: string;
  /** 団体戦を変更した後に対戦（ペアの team_match_id・左右）を読み直す */
  reloadMatches: () => Promise<void>;
};

/** 団体戦のチーム名・含めるペア */
export type TeamMatchInput = { team1Name: string; team2Name: string; matchIds: string[] };

/**
 * 試合の編集画面の団体戦の操作（作成・変更・解除・ペアの左右の入れ替え）．
 * 対戦の編集（結果・組み合わせ）とは別に，操作ごとにすぐ保存する
 */
export function useTeamMatchEdit({ date, matchNo, reloadMatches }: UseTeamMatchEditParams) {
  const [teamMatches, setTeamMatches] = useState<TeamMatch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const { submitting: busy, beginSubmit, endSubmit } = useSubmitGuard();

  const fetchTeamMatches = useCallback(async (isStale: () => boolean = () => false) => {
    try {
      const res = await apiFetch(`/api/team-matches?date_from=${date}&date_to=${date}`);
      if (!res.ok) throw new Error(TEAM_MATCH_MESSAGES.fetchFailed);
      const data: unknown = await res.json();
      if (isStale()) return;
      // 一覧以外の応答（想定外の形）は団体戦なしとして扱う
      setTeamMatches(Array.isArray(data) ? (data as TeamMatch[]) : []);
    } catch (e) {
      if (isStale()) return;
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

  /** API を呼び，成功したら団体戦と対戦を読み直す（失敗時はエラーを表示して false） */
  const run = async (request: () => Promise<Response>, fallbackMessage: string): Promise<boolean> => {
    if (!beginSubmit()) return false;
    setError(null);
    try {
      const res = await request();
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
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

  const createTeamMatch = (input: TeamMatchInput) =>
    run(
      () => jsonRequest('/api/team-matches', 'POST', { date, matchNo: Number(matchNo), ...input }),
      TEAM_MATCH_MESSAGES.createFailed,
    );

  const updateTeamMatch = (id: string, input: TeamMatchInput) =>
    run(() => jsonRequest(`/api/team-matches/${id}`, 'PUT', input), TEAM_MATCH_MESSAGES.updateFailed);

  const dissolveTeamMatch = (id: string) =>
    run(() => jsonRequest(`/api/team-matches/${id}`, 'DELETE'), TEAM_MATCH_MESSAGES.deleteFailed);

  /**
   * ペアの左右を入れ替える（どちらのチームの選手かを直す）．対戦時の級も一緒に入れ替える．
   * 勝者・枚数差は選手に付いているためそのまま
   */
  const swapSides = (match: MatchEditData) =>
    run(
      () => jsonRequest(`/api/matches/${match.id}`, 'PUT', { swap_sides: true }),
      TEAM_MATCH_MESSAGES.swapFailed,
    );

  return {
    teamMatches,
    busy,
    error,
    createTeamMatch,
    updateTeamMatch,
    dissolveTeamMatch,
    swapSides,
  };
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { MATCH_DRAFT_REQUEST_TIMEOUT_MS } from '@/constants/match-draft';
import type { RealtimeTable } from '@/constants/realtime';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { apiFetch } from '@/lib/api/client';

import type { RestRecord } from '../utils/rest-scoring';
import type { MatchRecord } from '../utils/types';

/** 組み合わせの計算に使う履歴のテーブル */
const HISTORY_TABLES: readonly RealtimeTable[] = ['matches', 'match_rests'];

type HistoryData = {
  matches: MatchRecord[];
  rests: RestRecord[];
  /** 取得を始めた時点の historyRevision（それより後に分かった保存は含まないことがある） */
  revision: number;
};

/** 履歴の取得の状態 */
export type HistoryLoad = {
  /** 1 度でも取得できたか（できるまでは組み合わせを計算させない） */
  ready: boolean;
  /** 最後の取得に失敗したか（ready なら前回の履歴を使い続けている） */
  failed: boolean;
  /** 自分の保存で古くなったと分かっている履歴か（取り直せるまで組み合わせを計算させない） */
  outdated?: boolean;
  retrying: boolean;
  onRetry: () => void;
};

async function fetchJson<T>(path: string): Promise<T> {
  // 応答が無いまま読み込み中が続かないよう，時間を区切って失敗にする
  const res = await apiFetch(path, { signal: AbortSignal.timeout(MATCH_DRAFT_REQUEST_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

/**
 * 組み合わせの計算に使う対戦・休みの履歴を取得し，自分と他の人の保存に合わせて取り直す．
 * 対戦と休みの片方だけ新しくならないよう，両方取れたときだけ差し替える
 * @param enabled - 取得するか（別の画面へ移る途中のロールでは取得しない）
 * @param historyRevision - 自分の保存で履歴が古くなったと分かった回数（useMatchDraft）．
 *   増えたら，リアルタイムの通知を待たずに取り直す（通知は遅れて届き，接続が切れていれば届かない）
 */
export function useDecisionHistory(enabled: boolean, historyRevision = 0) {
  const [data, setData] = useState<HistoryData | null>(null);
  /** 最後の取得に失敗したとき，その取得を始めた時点の historyRevision（失敗していなければ null） */
  const [failedRevision, setFailedRevision] = useState<number | null>(null);
  const [retrying, setRetrying] = useState(false);
  const latestRequest = useRef(0);

  const load = useCallback(async (revision: number) => {
    const request = ++latestRequest.current;
    let next: HistoryData | null = null;
    try {
      const [matches, rests] = await Promise.all([
        fetchJson<MatchRecord[]>('/api/matches'),
        fetchJson<RestRecord[]>('/api/match-rests'),
      ]);
      next = { matches, rests, revision };
    } catch (err) {
      console.error('Failed to fetch match history:', err);
    }
    // 取得が重なったら，後から始めたほうの結果を使う
    if (request !== latestRequest.current) return;
    if (next) setData(next);
    setFailedRevision(next === null ? revision : null);
    setRetrying(false);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    async function loadForRevision() {
      await load(historyRevision);
    }
    void loadForRevision();
  }, [enabled, load, historyRevision]);

  // 他の人が保存した対戦・休みも踏まえて組み合わせを決められるよう，履歴を取り直す
  useRealtimeRefresh(HISTORY_TABLES, () => {
    if (enabled) void load(historyRevision);
  });

  // 保存より前の取得の失敗は，保存後の取り直しの結果が出るまで警告しない（保存後も失敗したと誤解させないため）．
  // 1 度も取得できていない間は残す（消すと画面全体が読み込み中に戻る）
  const failed = failedRevision !== null && (data === null || failedRevision === historyRevision);

  const historyLoad: HistoryLoad = {
    ready: data !== null,
    failed,
    outdated: data !== null && data.revision < historyRevision,
    retrying,
    onRetry: () => {
      setRetrying(true);
      void load(historyRevision);
    },
  };

  return {
    history: data?.matches ?? [],
    restHistory: data?.rests ?? [],
    /** 最初の取得の結果（成功・失敗）がまだ出ていないか */
    loading: data === null && !failed,
    historyLoad,
  };
}

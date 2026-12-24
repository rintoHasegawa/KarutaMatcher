'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import type { RealtimeTable } from '@/constants/realtime';
import { useSession } from '@/contexts/auth-context';
import { useRealtime } from '@/contexts/realtime-context';
import { useLocalToday } from '@/hooks/use-local-today';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { WRITE_ROLES } from '@/lib/auth/roles';

import { hydrateDraft } from '../utils/draft-state';
import { removeLegacySession } from './match-decision-session';
import { createMatchDraftSync, latestDate } from './match-draft-sync';

/** 選手の一覧（名前・級・区分）に影響するテーブル */
const PLAYER_TABLES: readonly RealtimeTable[] = ['players', 'grade_templates', 'grade_options'];

export type MatchDraft = ReturnType<typeof useMatchDraftSync>;

/**
 * 対戦決定の下書きを，同じかるた会の他の端末と同期する（MatchDraftProvider が 1 つだけ使う）．
 * 他の端末の変更は Realtime の通知（version だけ）を受けて API で取り直す．
 * 書き込みの権限が無いロールでは何も取得しない（今の画面は開いた時点で別の画面へ移る）
 */
export function useMatchDraftSync() {
  const { orgId, role } = useSession();
  const canWrite = WRITE_ROLES.includes(role);
  const [sync] = useState(() => createMatchDraftSync(orgId));
  const snapshot = useSyncExternalStore(sync.subscribe, sync.getSnapshot, sync.getSnapshot);
  const today = useLocalToday();
  const realtime = useRealtime();
  const subscribeDraftChanges = realtime?.subscribeDraftChanges;

  useEffect(() => {
    removeLegacySession();
  }, []);

  useEffect(() => {
    sync.setToday(today);
  }, [sync, today]);

  useEffect(() => {
    if (!canWrite) return;
    sync.start();
    const handleVisible = () => {
      if (document.visibilityState === 'visible') sync.resync();
    };
    window.addEventListener('online', sync.resync);
    document.addEventListener('visibilitychange', handleVisible);
    return () => {
      sync.stop();
      window.removeEventListener('online', sync.resync);
      document.removeEventListener('visibilitychange', handleVisible);
    };
  }, [sync, canWrite]);

  useEffect(() => {
    if (!canWrite || !subscribeDraftChanges) return;
    return subscribeDraftChanges((version) => {
      // null は参加・再接続（切れていた間の変更を取りこぼしたかもしれない）
      if (version === null) sync.resync();
      else sync.notifyVersion(version);
    });
  }, [sync, canWrite, subscribeDraftChanges]);

  useRealtimeRefresh(PLAYER_TABLES, () => {
    if (canWrite) sync.refreshPlayers();
  });

  const { players, draft } = snapshot;
  /** 画面の状態（選手の実体・ペアの添字）．下書き・選手一覧・今日の日付が揃うまでは null */
  const state = useMemo(
    () => (draft && players && today !== null ? hydrateDraft(draft, players) : null),
    [draft, players, today],
  );

  return {
    state,
    attendanceChoiceId: draft?.attendanceChoiceId ?? null,
    /** 下書きの日付（表示と保存に使う）．未確定（サーバー描画中）は null */
    date: today === null ? null : latestDate(snapshot.rowDate, today),
    hasPending: snapshot.hasPending,
    delayed: snapshot.delayed,
    unsupported: snapshot.unsupported,
    loadError: snapshot.loadError,
    error: snapshot.error,
    disconnected: realtime?.status === 'disconnected',
    lastCommit: snapshot.lastCommit,
    historyRevision: snapshot.historyRevision,
    clearLastCommit: sync.clearLastCommit,
    countLostPairs: sync.countLostPairs,
    dispatch: sync.dispatch,
    commit: sync.commit,
  };
}

'use client';

import { useCallback, useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

import { apiFetch } from '@/lib/api/client';
import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import type { RealtimeTable } from '@/constants/realtime';
import { useOrgId } from '@/contexts/org-context';
import type { MatchRecord } from '@/features/match-decision/utils/types';
import type { RestRecord } from '@/features/match-decision/utils/rest-scoring';
import { MatchDecisionLayout } from '@/features/match-decision/components/MatchDecisionLayout';
import { useMatchDraft } from '@/features/match-decision/contexts/match-draft-context';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

/** 組み合わせの計算に使う履歴のテーブル */
const HISTORY_TABLES: readonly RealtimeTable[] = ['matches', 'match_rests'];

/** 1 人では対戦を組めない */
const MIN_PARTICIPANTS = 2;

export default function MatchDecidePage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/matches');
  const { state, loadError } = useMatchDraft();
  const [history, setHistory] = useState<MatchRecord[]>([]);
  const [restHistory, setRestHistory] = useState<RestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);

  const isDraftReady = state !== null;
  const hasEnoughParticipants = state !== null && state.selectedIds.size >= MIN_PARTICIPANTS;
  // 開いた後に他の人が参加者を減らしたときは，急に別の画面へ移らず，下の案内を出す
  const [hasEntered, setHasEntered] = useState(false);
  if (hasEnoughParticipants && !hasEntered) setHasEntered(true);

  // 参加者未選択のまま直接開かれた場合は参加者選択に戻す
  useEffect(() => {
    if (isDraftReady && !hasEnoughParticipants && !hasEntered) {
      router.replace(orgPath(orgId, '/matches'));
    }
  }, [isDraftReady, hasEnoughParticipants, hasEntered, router, orgId]);

  const fetchHistory = useCallback(async () => {
    const [historyRes, restRes] = await Promise.all([apiFetch('/api/matches'), apiFetch('/api/match-rests')]);
    if (historyRes.ok) setHistory(await historyRes.json());
    if (restRes.ok) setRestHistory(await restRes.json());
  }, []);

  useEffect(() => {
    if (isRedirecting || !hasEntered) return;

    async function fetchInitial() {
      setLoading(true);
      try {
        await fetchHistory();
      } finally {
        setLoading(false);
      }
    }

    fetchInitial();
  }, [isRedirecting, hasEntered, fetchHistory]);

  // 他の人が保存した対戦・休みも踏まえて組み合わせを決められるよう，履歴を取り直す
  useRealtimeRefresh(HISTORY_TABLES, () => {
    if (!hasEntered) return;
    fetchHistory().catch((err: unknown) => {
      console.error('Failed to refresh match history:', err);
    });
  });

  const handleSaved = () => {
    setSaved(true);
  };

  if (isRedirecting) return null;

  // 取得できない理由は MatchDraftNotice（layout）が出す
  if (!state && loadError) return null;

  if (!state || (hasEntered && loading)) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  if (!hasEnoughParticipants) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">有効な参加者が不足しています。</p>
        <Link href={orgPath(orgId, '/matches')} className="mt-2 inline-block text-sm text-blue-600 hover:underline">
          ← 参加者選択に戻る
        </Link>
      </div>
    );
  }

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <div className="mb-6">
        <Link href={orgPath(orgId, '/matches')} className="text-sm text-blue-600 hover:underline">
          ← 参加者選択に戻る
        </Link>
      </div>

      {saved && (
        <div className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          対戦データを保存しました
        </div>
      )}

      <MatchDecisionLayout
        history={history}
        restHistory={restHistory}
        onSaved={handleSaved}
      />
    </div>
  );
}

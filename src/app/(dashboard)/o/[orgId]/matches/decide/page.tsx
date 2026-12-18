'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

import { apiFetch } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import { SELECTED_PARTICIPANTS_STORAGE_KEY } from '@/constants/match';
import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { useOrgId } from '@/contexts/org-context';
import {
  toMatchPlayer,
  type MatchPlayer,
  type MatchRecord,
  type PlayerWithGrade,
} from '@/features/match-decision/utils/types';
import type { RestRecord } from '@/features/match-decision/utils/rest-scoring';
import { MatchDecisionLayout } from '@/features/match-decision/components/MatchDecisionLayout';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

export default function MatchDecidePage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/matches');
  // 参加者は前画面が sessionStorage に書いた値で固定されるため、初回レンダー時に一度だけ読む
  const [participantIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    const stored = sessionStorage.getItem(SELECTED_PARTICIPANTS_STORAGE_KEY);
    if (!stored) return [];
    return JSON.parse(stored) as string[];
  });
  const [players, setPlayers] = useState<MatchPlayer[]>([]);
  const [history, setHistory] = useState<MatchRecord[]>([]);
  const [restHistory, setRestHistory] = useState<RestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);

  // 参加者未選択のまま直接開かれた場合は参加者選択に戻す
  useEffect(() => {
    if (participantIds.length < 2) {
      router.replace(orgPath(orgId, '/matches'));
    }
  }, [participantIds, router, orgId]);

  useEffect(() => {
    if (isRedirecting) return;
    if (participantIds.length < 2) return;

    async function fetchData() {
      setLoading(true);
      try {
        const [playersRes, historyRes, restRes] = await Promise.all([
          apiFetch(playersApiPath()),
          apiFetch('/api/matches'),
          apiFetch('/api/match-rests'),
        ]);

        if (playersRes.ok) {
          const data: PlayerWithGrade[] = await playersRes.json();
          setPlayers(data.map(toMatchPlayer));
        }

        if (historyRes.ok) {
          const data = await historyRes.json();
          setHistory(data);
        }

        if (restRes.ok) {
          const data = await restRes.json();
          setRestHistory(data);
        }
      } finally {
        setLoading(false);
      }
    }

    fetchData();
  }, [isRedirecting, participantIds]);

  const selectedPlayers = players.filter((p) =>
    participantIds.includes(p.id),
  );

  const handleSaved = () => {
    setSaved(true);
  };

  if (isRedirecting) return null;

  if (loading) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  if (selectedPlayers.length < 2) {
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
        players={selectedPlayers}
        history={history}
        restHistory={restHistory}
        onSaved={handleSaved}
      />
    </div>
  );
}

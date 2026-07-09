'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

import { apiFetch } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import { orgPath } from '@/constants/org';
import { useOrgId } from '@/contexts/org-context';
import type { MatchPlayer, MatchRecord } from '@/features/match-decision/utils/types';
import type { RestRecord } from '@/features/match-decision/utils/rest-scoring';
import { MatchDecisionLayout } from '@/features/match-decision/components/MatchDecisionLayout';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

type PlayerWithGrade = {
  id: string;
  org_id: string;
  name: string;
  name_kana: string;
  grade_option_id: string | null;
  rank: string;
  is_guest: boolean;
  is_active: boolean;
  guest_org_name: string | null;
  deleted_at: string | null;
  grade_options: { label: string; sort_order: number } | null;
};

export default function MatchDecidePage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/matches');
  const [participantIds, setParticipantIds] = useState<string[]>([]);
  const [players, setPlayers] = useState<MatchPlayer[]>([]);
  const [history, setHistory] = useState<MatchRecord[]>([]);
  const [restHistory, setRestHistory] = useState<RestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const stored = sessionStorage.getItem('selectedParticipantIds');
    if (!stored) {
      router.replace(orgPath(orgId, '/matches'));
      return;
    }
    const ids: string[] = JSON.parse(stored);
    if (ids.length < 2) {
      router.replace(orgPath(orgId, '/matches'));
      return;
    }
    setParticipantIds(ids);
  }, [router, orgId]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [playersRes, historyRes, restRes] = await Promise.all([
        apiFetch(playersApiPath()),
        apiFetch('/api/matches'),
        apiFetch('/api/match-rests'),
      ]);

      if (playersRes.ok) {
        const data: PlayerWithGrade[] = await playersRes.json();
        setPlayers(
          data.map((p) => ({
            id: p.id,
            name: p.name,
            name_kana: p.name_kana,
            rank: p.rank,
            grade_option_id: p.grade_option_id,
            is_active: p.is_active,
            gradeLabel: p.grade_options?.label,
            gradeSortOrder: p.grade_options?.sort_order,
          })),
        );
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
  }, []);

  useEffect(() => {
    if (isRedirecting) return;
    if (participantIds.length >= 2) {
      fetchData();
    }
  }, [isRedirecting, participantIds, fetchData]);

  const selectedPlayers = players.filter((p) =>
    participantIds.includes(p.id),
  );

  const handleSaved = () => {
    setSaved(true);
  };

  if (isRedirecting) return null;

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  if (selectedPlayers.length < 2) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-gray-500">有効な参加者が不足しています。</p>
        <Link href={orgPath(orgId, '/matches')} className="mt-2 inline-block text-sm text-blue-600 hover:underline">
          ← 参加者選択に戻る
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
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

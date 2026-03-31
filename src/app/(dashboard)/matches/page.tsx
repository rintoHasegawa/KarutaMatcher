'use client';

import { useState, useEffect, useCallback } from 'react';

import type { MatchPlayer, MatchRecord } from '@/features/match-decision/utils/types';
import { MatchDecisionBoard } from '@/features/match-decision/components/MatchDecisionBoard';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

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

export default function MatchesPage() {
  const [players, setPlayers] = useState<MatchPlayer[]>([]);
  const [history, setHistory] = useState<MatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);
  const { sortOrder } = useSortSettings();

  const fetchData = useCallback(async () => {
    setLoading(true);
    setSaved(false);
    try {
      const [playersRes, historyRes] = await Promise.all([
        fetch('/api/players?sort_field=name&sort_order=asc&active=all'),
        fetch('/api/matches'),
      ]);

      if (playersRes.ok) {
        const data: PlayerWithGrade[] = await playersRes.json();
        setPlayers(
          data.map((p) => ({ id: p.id, name: p.name, name_kana: p.name_kana, rank: p.rank, grade_option_id: p.grade_option_id, is_active: p.is_active, gradeLabel: p.grade_options?.label, gradeSortOrder: p.grade_options?.sort_order })),
        );
      }

      if (historyRes.ok) {
        const data = await historyRes.json();
        setHistory(data);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleSaved = () => {
    setSaved(true);
    fetchData();
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="mb-6 text-xl font-bold text-gray-900">対戦決定</h1>

      {saved && (
        <div className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          対戦データを保存しました
        </div>
      )}

      {players.length === 0 ? (
        <p className="text-gray-500">
          選手が登録されていません。先に選手を登録してください。
        </p>
      ) : (
        <MatchDecisionBoard
          players={players}
          history={history}
          sortOrder={sortOrder}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}

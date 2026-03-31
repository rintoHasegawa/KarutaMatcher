'use client';

import { useState, useEffect, useCallback } from 'react';

import type { MatchWithPlayers, HistoryFilter, Player } from '../utils/types';

type UseMatchHistoryPageReturn = {
  matches: MatchWithPlayers[];
  players: Player[];
  loading: boolean;
  error: string | null;
  filter: HistoryFilter;
  setFilter: (filter: HistoryFilter) => void;
  updateResult: (id: string, winnerId: string | null, cardDiff: number | null) => Promise<void>;
  deleteMatch: (id: string) => Promise<void>;
  refresh: () => void;
};

export function useMatchHistoryPage(): UseMatchHistoryPageReturn {
  const [matches, setMatches] = useState<MatchWithPlayers[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<HistoryFilter>({
    dateFrom: '',
    dateTo: '',
    playerName: '',
  });
  const [refreshKey, setRefreshKey] = useState(0);

  const refresh = useCallback(() => {
    setRefreshKey((prev) => prev + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const fetchData = async () => {
      setLoading(true);
      setError(null);

      try {
        // 選手データを取得
        const playersRes = await fetch('/api/players?sort_field=name&sort_order=asc');
        if (!playersRes.ok) throw new Error('選手データの取得に失敗しました');
        const playersData: Player[] = await playersRes.json();
        if (cancelled) return;
        setPlayers(playersData);

        // 対戦データを取得
        const params = new URLSearchParams();
        if (filter.dateFrom) params.set('date_from', filter.dateFrom);
        if (filter.dateTo) params.set('date_to', filter.dateTo);

        const matchesRes = await fetch(`/api/matches?${params.toString()}`);
        if (!matchesRes.ok) throw new Error('対戦データの取得に失敗しました');
        const matchesData = await matchesRes.json();
        if (cancelled) return;

        // 選手名マップを作成
        const playerMap = new Map(playersData.map((p) => [p.id, p]));

        // 選手名フィルターを適用し、選手情報を付与
        let filtered = matchesData.map((m: MatchWithPlayers) => ({
          ...m,
          player1: playerMap.get(m.player1_id) ?? null,
          player2: playerMap.get(m.player2_id) ?? null,
        }));

        if (filter.playerName) {
          const keyword = filter.playerName.toLowerCase();
          filtered = filtered.filter(
            (m: MatchWithPlayers) =>
              (m.player1?.name ?? '').toLowerCase().includes(keyword) ||
              (m.player1?.name_kana ?? '').toLowerCase().includes(keyword) ||
              (m.player2?.name ?? '').toLowerCase().includes(keyword) ||
              (m.player2?.name_kana ?? '').toLowerCase().includes(keyword),
          );
        }

        setMatches(filtered);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'エラーが発生しました');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [filter, refreshKey]);

  const updateResult = useCallback(
    async (id: string, winnerId: string | null, cardDiff: number | null) => {
      const res = await fetch(`/api/matches/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ winner_id: winnerId, card_diff: cardDiff }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error ?? '更新に失敗しました');
      }

      refresh();
    },
    [refresh],
  );

  const deleteMatch = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/matches/${id}`, { method: 'DELETE' });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error ?? '削除に失敗しました');
      }

      refresh();
    },
    [refresh],
  );

  return {
    matches,
    players,
    loading,
    error,
    filter,
    setFilter,
    updateResult,
    deleteMatch,
    refresh,
  };
}

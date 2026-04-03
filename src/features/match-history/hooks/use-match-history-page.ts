'use client';

import { useState, useEffect, useCallback } from 'react';

import type { MatchWithPlayers, HistoryFilter, Player } from '../utils/types';

type UseMatchHistoryPageReturn = {
  matches: MatchWithPlayers[];
  loading: boolean;
  error: string | null;
  filter: HistoryFilter;
  setFilter: (filter: HistoryFilter) => void;
  toggleLock: (date: string, matchNo: number, isLocked: boolean) => Promise<void>;
};

export function useMatchHistoryPage(): UseMatchHistoryPageReturn {
  const [matches, setMatches] = useState<MatchWithPlayers[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<HistoryFilter>({
    dateFrom: '',
    dateTo: '',
    playerName: '',
  });
  useEffect(() => {
    let cancelled = false;

    const fetchData = async () => {
      setLoading(true);
      setError(null);

      try {
        const playersRes = await fetch('/api/players?sort_field=name&sort_order=asc&active=all');
        if (!playersRes.ok) throw new Error('選手データの取得に失敗しました');
        const playersData: Player[] = await playersRes.json();
        if (cancelled) return;

        const params = new URLSearchParams();
        if (filter.dateFrom) params.set('date_from', filter.dateFrom);
        if (filter.dateTo) params.set('date_to', filter.dateTo);

        const matchesRes = await fetch(`/api/matches?${params.toString()}`);
        if (!matchesRes.ok) throw new Error('対戦データの取得に失敗しました');
        const matchesData = await matchesRes.json();
        if (cancelled) return;

        const playerMap = new Map(playersData.map((p) => [p.id, p]));

        let filtered = matchesData.map((m: MatchWithPlayers) => {
          const p1 = playerMap.get(m.player1_id);
          const p2 = playerMap.get(m.player2_id);
          return {
            ...m,
            player1: p1 ? { ...p1, rank: m.player1_rank } : null,
            player2: p2 ? { ...p2, rank: m.player2_rank } : null,
          };
        });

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
  }, [filter]);

  const toggleLock = useCallback(
    async (date: string, matchNo: number, isLocked: boolean) => {
      const res = await fetch('/api/matches/lock', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, matchNo, isLocked }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error ?? 'ロック切替に失敗しました');
      }

      setMatches((prev) =>
        prev.map((m) =>
          m.date === date && m.match_no === matchNo
            ? { ...m, is_locked: isLocked }
            : m,
        ),
      );
    },
    [],
  );

  return {
    matches,
    loading,
    error,
    filter,
    setFilter,
    toggleLock,
  };
}

'use client';

import { useState, useEffect, useCallback } from 'react';

import { apiFetch } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import { playerMatchesKeyword } from '@/utils/player-search';

import type { MatchWithPlayers, HistoryFilter, Player } from '../utils/types';

/** 休み情報: date+matchNo → 休みの選手（参加人数に数えるため ID も持つ） */
export type RestPlayerMap = Map<string, { playerId: string; name: string; deleted: boolean }>;

type UseMatchHistoryPageReturn = {
  matches: MatchWithPlayers[];
  restPlayerMap: RestPlayerMap;
  loading: boolean;
  error: string | null;
  filter: HistoryFilter;
  setFilter: (filter: HistoryFilter) => void;
  toggleLock: (date: string, matchNo: number, isLocked: boolean) => Promise<void>;
};

export function useMatchHistoryPage(): UseMatchHistoryPageReturn {
  const [matches, setMatches] = useState<MatchWithPlayers[]>([]);
  const [restPlayerMap, setRestPlayerMap] = useState<RestPlayerMap>(new Map());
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
        // 削除済みの選手の名前も解決できるよう削除済みを含めて取得する（Issue #173）
        const playersRes = await apiFetch(playersApiPath('all', { includeDeleted: true }));
        if (!playersRes.ok) throw new Error('選手データの取得に失敗しました');
        const playersData: Player[] = await playersRes.json();
        if (cancelled) return;

        const params = new URLSearchParams();
        if (filter.dateFrom) params.set('date_from', filter.dateFrom);
        if (filter.dateTo) params.set('date_to', filter.dateTo);

        const [matchesRes, restRes] = await Promise.all([
          apiFetch(`/api/matches?${params.toString()}`),
          apiFetch(`/api/match-rests?${filter.dateFrom ? `date_from=${filter.dateFrom}` : ''}`),
        ]);
        if (!matchesRes.ok) throw new Error('対戦データの取得に失敗しました');
        const matchesData = await matchesRes.json();
        if (cancelled) return;

        const playerMap = new Map(playersData.map((p) => [p.id, p]));

        // 休み情報を構築
        const rMap: RestPlayerMap = new Map();
        if (restRes.ok) {
          const restData: { player_id: string; date: string; match_no: number }[] = await restRes.json();
          for (const r of restData) {
            const player = playerMap.get(r.player_id);
            const key = `${r.date}:${r.match_no}`;
            rMap.set(key, {
              playerId: r.player_id,
              name: player?.name ?? '不明',
              deleted: player?.deleted_at != null,
            });
          }
        }
        setRestPlayerMap(rMap);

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
              (m.player1 != null && playerMatchesKeyword(m.player1, keyword)) ||
              (m.player2 != null && playerMatchesKeyword(m.player2, keyword)),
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
      const res = await apiFetch('/api/matches/lock', {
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
    restPlayerMap,
    loading,
    error,
    filter,
    setFilter,
    toggleLock,
  };
}

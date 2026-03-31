'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { DEFAULT_SORT_FIELD, DEFAULT_SORT_ORDER } from '@/constants/player';
import type { PlayerSortField, PlayerSortOrder } from '@/constants/player';
import type { Database } from '@/types/database';

type PlayerRow = Database['public']['Tables']['players']['Row'];

export type PlayerWithGrade = PlayerRow & {
  grade_options: { label: string } | null;
};

/** 選手一覧の取得・検索・並べ替えを管理するフック */
export function usePlayers() {
  const [players, setPlayers] = useState<PlayerWithGrade[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<PlayerSortField>(DEFAULT_SORT_FIELD);
  const [sortOrder, setSortOrder] = useState<PlayerSortOrder>(DEFAULT_SORT_ORDER);
  const isMounted = useRef(false);

  const fetchPlayers = useCallback(async () => {
    setLoading(true);
    setError(null);

    const params = new URLSearchParams();
    if (search) params.set('search', search);
    params.set('sort_field', sortField);
    params.set('sort_order', sortOrder);

    const res = await fetch(`/api/players?${params.toString()}`);

    if (!res.ok) {
      const body = await res.json();
      setError(body.error ?? '選手の取得に失敗しました');
      setLoading(false);
      return;
    }

    const data = await res.json();
    setPlayers(data);
    setLoading(false);
  }, [search, sortField, sortOrder]);

  useEffect(() => {
    if (!isMounted.current) {
      isMounted.current = true;
    }
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);

      const params = new URLSearchParams();
      if (search) params.set('search', search);
      params.set('sort_field', sortField);
      params.set('sort_order', sortOrder);

      const res = await fetch(`/api/players?${params.toString()}`);
      if (cancelled) return;

      if (!res.ok) {
        const body = await res.json();
        setError(body.error ?? '選手の取得に失敗しました');
        setLoading(false);
        return;
      }

      const data = await res.json();
      setPlayers(data);
      setLoading(false);
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [search, sortField, sortOrder]);

  return {
    players,
    loading,
    error,
    search,
    setSearch,
    sortField,
    setSortField,
    sortOrder,
    setSortOrder,
    refetch: fetchPlayers,
  };
}

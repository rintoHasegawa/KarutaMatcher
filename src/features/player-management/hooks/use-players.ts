'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { apiFetch } from '@/lib/api/client';
import type { ActiveFilter } from '@/constants/player';
import { DEFAULT_SORT_ORDER } from '@/constants/sort';
import type { SortField } from '@/constants/sort';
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
  const [sortField, setSortField] = useState<SortField>(DEFAULT_SORT_ORDER[0]);
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('active');
  const isMounted = useRef(false);

  const fetchPlayers = useCallback(async () => {
    setLoading(true);
    setError(null);

    const params = new URLSearchParams();
    // 空白だけのキーワードは検索なしとして扱う（一覧の 0 件表示の判定と合わせる）
    if (search.trim()) params.set('search', search.trim());
    params.set('sort_field', sortField);
    params.set('sort_order', 'asc');
    params.set('active', activeFilter);

    const res = await apiFetch(`/api/players?${params.toString()}`);

    if (!res.ok) {
      const body = await res.json();
      setError(body.error ?? '選手の取得に失敗しました');
      setLoading(false);
      return;
    }

    const data = await res.json();
    setPlayers(data);
    setLoading(false);
  }, [search, sortField, activeFilter]);

  useEffect(() => {
    if (!isMounted.current) {
      isMounted.current = true;
    }
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);

      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      params.set('sort_field', sortField);
      params.set('sort_order', 'asc');
      params.set('active', activeFilter);

      const res = await apiFetch(`/api/players?${params.toString()}`);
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
  }, [search, sortField, activeFilter]);

  return {
    players,
    loading,
    error,
    search,
    setSearch,
    sortField,
    setSortField,
    activeFilter,
    setActiveFilter,
    refetch: fetchPlayers,
  };
}

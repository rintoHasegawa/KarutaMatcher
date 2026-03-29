'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { PlayerSortOption } from '@/constants/player';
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
  const [sort, setSort] = useState<PlayerSortOption>('name_asc');
  const isMounted = useRef(false);

  const fetchPlayers = useCallback(async () => {
    setLoading(true);
    setError(null);

    const params = new URLSearchParams();
    if (search) params.set('search', search);
    params.set('sort', sort);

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
  }, [search, sort]);

  useEffect(() => {
    // 初回マウント時と search/sort 変更時にデータを取得する
    if (!isMounted.current) {
      isMounted.current = true;
    }
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);

      const params = new URLSearchParams();
      if (search) params.set('search', search);
      params.set('sort', sort);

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
  }, [search, sort]);

  return { players, loading, error, search, setSearch, sort, setSort, refetch: fetchPlayers };
}

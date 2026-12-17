'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { invalidateLastChanges } from '@/hooks/use-last-change';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { apiFetch } from '@/lib/api/client';
import type { ActiveFilter } from '@/constants/player';
import type { RealtimeTable } from '@/constants/realtime';
import { DEFAULT_SORT_ORDER } from '@/constants/sort';
import type { SortField } from '@/constants/sort';
import type { Database } from '@/types/database';

type PlayerRow = Database['public']['Tables']['players']['Row'];

export type PlayerWithGrade = PlayerRow & {
  grade_options: { label: string } | null;
};

const PLAYER_LIST_TABLES: readonly RealtimeTable[] = ['players', 'grade_options', 'grade_templates'];

/** 選手一覧の取得・検索・並べ替えを管理するフック */
export function usePlayers() {
  const [players, setPlayers] = useState<PlayerWithGrade[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>(DEFAULT_SORT_ORDER[0]);
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('active');
  const isMounted = useRef(false);
  // 他の人の保存による取り直しでは「読み込み中...」に切り替えず，今の一覧を出したまま差し替える
  const [refreshKey, setRefreshKey] = useState(0);
  const silentRef = useRef(false);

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
    const silent = silentRef.current;
    silentRef.current = false;

    async function load() {
      if (!silent) setLoading(true);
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
  }, [search, sortField, activeFilter, refreshKey]);

  /** 読み込み中の表示を出さずに今の条件で取り直す（他の人の変更を反映するとき） */
  const refresh = useCallback(() => {
    silentRef.current = true;
    setRefreshKey((k) => k + 1);
  }, []);

  // 一覧には区分の名前も出すため，区分・テンプレートの変更でも取り直す
  useRealtimeRefresh(PLAYER_LIST_TABLES, () => {
    invalidateLastChanges('players');
    refresh();
  });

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
    refresh,
  };
}

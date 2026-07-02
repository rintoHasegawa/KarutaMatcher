'use client';

import { useState, useEffect } from 'react';
import { apiFetch } from '@/lib/api/client';

/** 指定日の次の試合番号を取得するフック */
export function useNextMatchNo(date: string) {
  const [nextMatchNo, setNextMatchNo] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function fetchNextNo() {
      try {
        const res = await apiFetch(`/api/matches/next-match-no?date=${date}`);
        if (res.ok) {
          const { matchNo } = await res.json();
          if (!cancelled) setNextMatchNo(matchNo);
        }
      } catch {
        // エラー時は null のまま
      }
    }
    fetchNextNo();
    return () => { cancelled = true; };
  }, [date]);

  return nextMatchNo;
}

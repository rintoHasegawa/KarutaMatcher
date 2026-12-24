'use client';

import { useCallback, useEffect, useState } from 'react';

import type { RealtimeTable } from '@/constants/realtime';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { apiFetch } from '@/lib/api/client';
import type { Database } from '@/types/database';

// org_id は変更履歴用に DB で非正規化した列で，画面では使わない
type GradeOption = Omit<Database['public']['Tables']['grade_options']['Row'], 'org_id'>;

/** 区分の選択肢に関わるテーブル（テンプレートの切り替えは organizations の変更で届く） */
const GRADE_TABLES: readonly RealtimeTable[] = ['grade_options', 'grade_templates', 'organizations'];

/** かるた会の区分選択肢を取得するフック */
export function useGradeOptions() {
  const [gradeOptions, setGradeOptions] = useState<GradeOption[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchGradeOptions = useCallback(async () => {
    try {
      const res = await apiFetch('/api/grade-options');
      if (!res.ok) throw new Error(`/api/grade-options: ${res.status}`);
      setGradeOptions(await res.json());
    } catch (error) {
      console.error('Failed to fetch grade options:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(fetchGradeOptions);
  }, [fetchGradeOptions]);

  useRealtimeRefresh(GRADE_TABLES, fetchGradeOptions);

  return { gradeOptions, loading };
}

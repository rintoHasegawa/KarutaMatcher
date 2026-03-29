'use client';

import { useEffect, useState } from 'react';

import type { Database } from '@/types/database';

type GradeOption = Database['public']['Tables']['grade_options']['Row'];

export function useGradeOptions() {
  const [gradeOptions, setGradeOptions] = useState<GradeOption[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchGradeOptions() {
      const res = await fetch('/api/grade-options');
      if (res.ok) {
        const data = await res.json();
        setGradeOptions(data);
      }
      setLoading(false);
    }
    fetchGradeOptions();
  }, []);

  return { gradeOptions, loading };
}

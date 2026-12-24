'use client';

import { useCallback } from 'react';

import { apiFetch } from '@/lib/api/client';
import { GRADE_TEMPLATE_MESSAGES } from '@/constants/messages';
import { useAsyncResource } from '@/hooks/use-async-resource';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';

type GradeTemplate = {
  id: string;
  name: string;
};

async function fetchTemplate(): Promise<GradeTemplate | null> {
  const res = await apiFetch('/api/grade-templates');
  if (!res.ok) throw new Error('failed to fetch grade template');
  return res.json();
}

/** 現在のテンプレート情報の取得・プリセット適用・削除を管理するフック */
export function useGradeTemplate() {
  const {
    data: template,
    setData: setTemplate,
    loading,
    error,
    setError,
    refetch,
    refresh,
  } = useAsyncResource<GradeTemplate | null>(fetchTemplate, null, GRADE_TEMPLATE_MESSAGES.fetchFailed);

  useRealtimeRefresh(['grade_templates', 'organizations'], () => {
    void refresh();
  });

  const applyPreset = useCallback(
    async (presetKey: string) => {
      setError(null);
      try {
        const res = await apiFetch('/api/grade-templates/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ presetKey }),
        });

        if (!res.ok) {
          const body = await res.json();
          setError(body.error ?? GRADE_TEMPLATE_MESSAGES.applyFailed);
          return false;
        }
      } catch {
        // 通信エラー・応答が JSON でない
        setError(GRADE_TEMPLATE_MESSAGES.applyFailed);
        return false;
      }

      await refetch();
      return true;
    },
    [refetch, setError],
  );

  const removeTemplate = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch('/api/grade-templates', { method: 'DELETE' });

      if (!res.ok) {
        const body = await res.json();
        setError(body.error ?? GRADE_TEMPLATE_MESSAGES.deleteFailed);
        return false;
      }
    } catch {
      // 通信エラー・応答が JSON でない
      setError(GRADE_TEMPLATE_MESSAGES.deleteFailed);
      return false;
    }

    setTemplate(null);
    return true;
  }, [setTemplate, setError]);

  return { template, loading, error, applyPreset, removeTemplate, refetch };
}

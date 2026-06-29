'use client';

import { useCallback, useEffect, useState } from 'react';

import { GRADE_TEMPLATE_MESSAGES } from '@/constants/messages';

type GradeTemplate = {
  id: string;
  name: string;
};

/** 現在のテンプレート情報の取得・プリセット適用・削除を管理するフック */
export function useGradeTemplate() {
  const [template, setTemplate] = useState<GradeTemplate | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchTemplate = useCallback(async () => {
    setLoading(true);
    setError(null);

    const res = await fetch('/api/grade-templates');
    if (!res.ok) {
      setError(GRADE_TEMPLATE_MESSAGES.fetchFailed);
      setLoading(false);
      return;
    }

    const data = await res.json();
    setTemplate(data);
    setLoading(false);
  }, []);

  // マウント時の初回取得。effect 内で同期的に setState しないよう
  // マイクロタスクへ逃がす（リフェッチ用の fetchTemplate 本体は変更しない）
  useEffect(() => {
    void Promise.resolve().then(fetchTemplate);
  }, [fetchTemplate]);

  const applyPreset = useCallback(async (presetKey: string) => {
    setError(null);
    const res = await fetch('/api/grade-templates/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ presetKey }),
    });

    if (!res.ok) {
      const body = await res.json();
      setError(body.error ?? GRADE_TEMPLATE_MESSAGES.applyFailed);
      return false;
    }

    await fetchTemplate();
    return true;
  }, [fetchTemplate]);

  const removeTemplate = useCallback(async () => {
    setError(null);
    const res = await fetch('/api/grade-templates', { method: 'DELETE' });

    if (!res.ok) {
      const body = await res.json();
      setError(body.error ?? GRADE_TEMPLATE_MESSAGES.deleteFailed);
      return false;
    }

    setTemplate(null);
    return true;
  }, []);

  return { template, loading, error, applyPreset, removeTemplate, refetch: fetchTemplate };
}

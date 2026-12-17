'use client';

import { useCallback } from 'react';

import { AUDIT_MESSAGES, AUDIT_TABLES } from '@/constants/audit';
import { useAsyncResource } from '@/hooks/use-async-resource';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { apiFetch } from '@/lib/api/client';

import type { AttentionPage } from '../utils/types';

const EMPTY: AttentionPage = {
  operations: [],
  names: { players: {}, gradeOptions: {}, gradeTemplates: {}, users: {} },
};

/** 直近の「確認が必要な変更」を読み込むフック */
export function useAttention(enabled: boolean) {
  const fetcher = useCallback(async (): Promise<AttentionPage> => {
    if (!enabled) return EMPTY;
    const res = await apiFetch('/api/audit-logs/attention');
    if (!res.ok) throw new Error(`attention: ${res.status}`);
    return res.json();
  }, [enabled]);

  const resource = useAsyncResource<AttentionPage>(fetcher, EMPTY, AUDIT_MESSAGES.attentionFetchFailed);
  const { refresh } = resource;
  useRealtimeRefresh(AUDIT_TABLES, () => {
    if (enabled) void refresh();
  });
  return resource;
}

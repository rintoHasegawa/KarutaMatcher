'use client';

import { useState } from 'react';

import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { invalidateLastChanges } from '@/hooks/use-last-change';
import { useSubmitGuard } from '@/hooks/use-submit-guard';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';

/**
 * 選んだ選手のアクティブ・非アクティブをまとめて切り替えるフック
 * @param onChanged - 一覧を取り直す（切り替えた後と，一覧が古くて見つからない選手がいたとき）
 */
export function useBulkActive(onChanged: () => void) {
  const { submitting, beginSubmit, endSubmit } = useSubmitGuard();
  const [error, setError] = useState<string | null>(null);

  /** @returns 切り替えられたら true */
  async function setActive(ids: readonly string[], isActive: boolean): Promise<boolean> {
    if (ids.length === 0 || !beginSubmit()) return false;
    setError(null);
    try {
      const res = await apiFetch('/api/players/bulk', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, isActive }),
      });
      if (res.ok) invalidateLastChanges('players');
      else setError(await readApiErrorMessage(res, PLAYER_MESSAGES.bulkUpdateFailed));
      if (res.ok || res.status === 404) onChanged();
      return res.ok;
    } catch (err) {
      console.error('Failed to update players:', err);
      setError(AUTH_MESSAGES.networkError);
      return false;
    } finally {
      endSubmit();
    }
  }

  return { submitting, error, setActive };
}

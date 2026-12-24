'use client';

import { useCallback, useState } from 'react';

import { AI_CONNECTIONS_MESSAGES } from '@/constants/mcp';
import { useAsyncResource } from '@/hooks/use-async-resource';
import { createClient } from '@/lib/supabase/client';

/**
 * 連携（AI クライアント）ごとの書き込みの許可の取得と変更。
 * 許可は DB 関数がログイン中の本人の分だけを読み書きする（AI クライアントのトークンでは呼べない）。
 * 一覧（use-oauth-grants）と分けるのは，許可の状態を取得できなくても，連携の一覧と解除を使えるようにするため
 */
export function useWritePermissions() {
  const fetcher = useCallback(async (): Promise<string[] | null> => {
    const { data, error } = await createClient().rpc('list_mcp_write_permissions');
    if (error || !data) {
      console.error('Failed to list MCP write permissions:', error);
      throw new Error('Failed to list MCP write permissions');
    }
    return data;
  }, []);
  // 取得できるまでは null（ON・OFF のどちらとも表示しない）
  const {
    data: allowedClientIds,
    error,
    refresh,
  } = useAsyncResource<string[] | null>(fetcher, null, AI_CONNECTIONS_MESSAGES.writePermissionListFailed);
  const [actionError, setActionError] = useState<string | null>(null);
  // 変更中のクライアント ID
  const [savingId, setSavingId] = useState<string | null>(null);

  /** 書き込みの許可を変え，保存された状態を取り直す */
  const setAllowed = useCallback(
    async (clientId: string, allowed: boolean): Promise<void> => {
      setActionError(null);
      setSavingId(clientId);
      try {
        const { error: saveError } = await createClient().rpc('set_mcp_write_permission', {
          p_client_id: clientId,
          p_allowed: allowed,
        });
        if (saveError) {
          console.error('Failed to change MCP write permission:', saveError);
          setActionError(AI_CONNECTIONS_MESSAGES.writePermissionFailed);
        }
      } catch (err) {
        console.error('Failed to change MCP write permission:', err);
        setActionError(AI_CONNECTIONS_MESSAGES.writePermissionFailed);
      }
      // 失敗したように見えても保存されていることがあるため，成否によらず取り直す
      await refresh();
      setSavingId(null);
    },
    [refresh],
  );

  /**
   * 連携を解除した後に，書き込みの許可を消す。
   * 失敗しても知らせない（解除で同意が無効になった時点で許可は効かず，つなぎ直しても OFF になるため）
   */
  const clear = useCallback(async (clientId: string): Promise<void> => {
    try {
      const { error: clearError } = await createClient().rpc('set_mcp_write_permission', {
        p_client_id: clientId,
        p_allowed: false,
      });
      if (clearError) console.error('Failed to clear MCP write permission:', clearError);
    } catch (err) {
      console.error('Failed to clear MCP write permission:', err);
    }
  }, []);

  // 取り直しに失敗すると前の値が残る．古い ON・OFF を見せないよう，エラーの間は不明（null）にする
  return { allowedClientIds: error ? null : allowedClientIds, error, actionError, savingId, setAllowed, clear };
}

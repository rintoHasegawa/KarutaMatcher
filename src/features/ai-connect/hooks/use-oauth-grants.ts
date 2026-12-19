'use client';

import { useCallback, useState } from 'react';
import type { OAuthGrant } from '@supabase/supabase-js';

import { AI_CONNECTIONS_MESSAGES } from '@/constants/mcp';
import { useAsyncResource } from '@/hooks/use-async-resource';
import { createClient } from '@/lib/supabase/client';

/**
 * ログイン中のユーザーが許可した AI クライアント（OAuth の grant）の一覧と解除。
 * Supabase Auth の OAuth 2.1 サーバーの API（`auth.oauth.listGrants` / `revokeGrant`）を
 * ブラウザのセッション（Cookie）で直接呼ぶ（本人の grant だけが返る・解除できる）
 */
export function useOAuthGrants() {
  const fetcher = useCallback(async (): Promise<OAuthGrant[]> => {
    const { data, error } = await createClient().auth.oauth.listGrants();
    if (error || !data) {
      console.error('Failed to list OAuth grants:', error);
      throw new Error('Failed to list OAuth grants');
    }
    return data;
  }, []);
  const { data: grants, loading, error, refetch } = useAsyncResource<OAuthGrant[]>(
    fetcher,
    [],
    AI_CONNECTIONS_MESSAGES.listFailed,
  );
  // 解除の失敗は一覧の取得エラーと分けて持つ（一覧を消さずにメッセージだけ出す）
  const [actionError, setActionError] = useState<string | null>(null);
  // 解除中のクライアント ID
  const [revokingId, setRevokingId] = useState<string | null>(null);

  /** 連携を解除する．成功したら一覧を取り直す */
  const revoke = useCallback(
    async (clientId: string): Promise<boolean> => {
      setActionError(null);
      setRevokingId(clientId);
      try {
        const { error: revokeError } = await createClient().auth.oauth.revokeGrant({ clientId });
        if (revokeError) {
          console.error('Failed to revoke OAuth grant:', revokeError);
          setActionError(AI_CONNECTIONS_MESSAGES.revokeFailed);
          return false;
        }
        await refetch();
        return true;
      } catch (err) {
        console.error('Failed to revoke OAuth grant:', err);
        setActionError(AI_CONNECTIONS_MESSAGES.revokeFailed);
        return false;
      } finally {
        setRevokingId(null);
      }
    },
    [refetch],
  );

  return { grants, loading, error, actionError, revokingId, revoke };
}

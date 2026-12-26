'use client';

import { useState } from 'react';

import { AUTH_MESSAGES } from '@/constants/messages';
import { createClient } from '@/lib/supabase/client';
import { ROUTES } from '@personal/constants/routes';
import { writeStoredFilter } from '@personal/lib/filter-storage';

/** ログアウト（この端末の，このアプリのセッションだけを終える） */
export function useLogout() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function logout() {
    setPending(true);
    setError('');
    try {
      // 既定の global は，かるた会アプリや AI 連携のセッションまで消す
      const { error: signOutError } = await createClient().auth.signOut({ scope: 'local' });
      if (signOutError) throw signOutError;
      writeStoredFilter(null);
      // 読み込み済みの記録をブラウザのメモリに残さないよう，ページごと読み直す
      window.location.assign(ROUTES.login);
    } catch (err) {
      console.error('Failed to sign out:', err);
      setError(AUTH_MESSAGES.networkError);
      setPending(false);
    }
  }

  return { logout, pending, error };
}

'use client';

import { useState } from 'react';

import { ErrorAlert } from '@/components/ui/ErrorAlert';
import { AUTH_MESSAGES } from '@/constants/messages';
import { createClient } from '@/lib/supabase/client';
import { ROUTES } from '@personal/constants/routes';

/** Google でログインするボタン */
export function GoogleLoginButton() {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleLogin() {
    setError('');
    setLoading(true);
    try {
      const { error: oauthError } = await createClient().auth.signInWithOAuth({
        provider: 'google',
        // 今開いているホストとポートへ戻す
        options: { redirectTo: `${window.location.origin}${ROUTES.authCallback}` },
      });
      // 成功すると Google の画面へ移るので，この後は失敗したときだけ動く
      if (oauthError) {
        setError('Google ログインを開始できませんでした。時間をおいて再度お試しください');
        setLoading(false);
      }
    } catch (err) {
      console.error('Failed to start Google OAuth:', err);
      setError(AUTH_MESSAGES.networkError);
      setLoading(false);
    }
  }

  return (
    <div className="mt-6 space-y-3">
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <button
        type="button"
        onClick={handleLogin}
        disabled={loading}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg border border-gray-300 bg-surface px-4 font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
      >
        <GoogleIcon />
        {loading ? 'Google の画面へ移動しています...' : 'Google で続ける'}
      </button>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.08-1.92 3.27-4.74 3.27-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.07H2.18a11 11 0 0 0 0 9.86l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z"
      />
    </svg>
  );
}

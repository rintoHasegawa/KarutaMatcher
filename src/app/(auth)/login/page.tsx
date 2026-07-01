'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';

import { AUTH_MESSAGES } from '@/constants/messages';
import { createClient } from '@/lib/supabase/client';

function LoginForm() {
  const searchParams = useSearchParams();
  const redirectTo = searchParams.get('redirectTo') ?? '/matches';

  const [email, setEmail] = useState('');
  const [error, setError] = useState(
    searchParams.get('error') === 'auth'
      ? 'ログインに失敗しました。リンクの有効期限が切れている可能性があります。もう一度お試しください'
      : '',
  );
  const [loading, setLoading] = useState(false);
  // マジックリンク送信後はフォームを送信済み状態にし、メール確認を促す
  const [magicLinkSent, setMagicLinkSent] = useState(false);

  // OAuth / マジックリンクとも、コールバックで元の遷移先へ戻すため redirectTo を引き継ぐ
  function buildCallbackUrl() {
    return `${window.location.origin}/auth/callback?redirectTo=${encodeURIComponent(redirectTo)}`;
  }

  async function handleGoogleLogin() {
    setError('');
    setLoading(true);

    try {
      const supabase = createClient();
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: buildCallbackUrl(),
        },
      });

      // signInWithOAuth はリダイレクトを伴うため、成功時はこの後の処理に到達しない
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

  async function handleMagicLink(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const supabase = createClient();
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email,
        options: {
          emailRedirectTo: buildCallbackUrl(),
          // 初回ログイン時はユーザーを自動作成し、オンボーディングへ誘導する
          shouldCreateUser: true,
        },
      });

      if (otpError) {
        setError('ログインリンクの送信に失敗しました。メールアドレスを確認して再度お試しください');
        setLoading(false);
        return;
      }

      setMagicLinkSent(true);
      setLoading(false);
    } catch (err) {
      console.error('Failed to send magic link:', err);
      setError(AUTH_MESSAGES.networkError);
      setLoading(false);
    }
  }

  if (magicLinkSent) {
    return (
      <div className="mt-6 space-y-4">
        <p className="rounded bg-green-50 px-3 py-2 text-sm text-green-600">
          ログインリンクをメールに送信しました。メールを確認してください
        </p>
        <button
          type="button"
          onClick={() => setMagicLinkSent(false)}
          className="w-full rounded border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          別のメールアドレスで送信する
        </button>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-4">
      {error && (
        <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>
      )}

      <button
        type="button"
        onClick={handleGoogleLogin}
        disabled={loading}
        className="flex w-full items-center justify-center gap-2 rounded border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
      >
        <GoogleIcon />
        Google で続ける
      </button>

      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-gray-200" />
        <span className="text-xs text-gray-400">または</span>
        <span className="h-px flex-1 bg-gray-200" />
      </div>

      <form onSubmit={handleMagicLink} className="space-y-4">
        <div>
          <label htmlFor="email" className="block text-sm font-medium text-gray-700">
            メールアドレス
          </label>
          <input
            id="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {loading ? '送信中...' : 'ログインリンクをメールで送る'}
        </button>
      </form>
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

export default function LoginPage() {
  return (
    <>
      <h1 className="text-center text-2xl font-bold">ログイン</h1>
      <Suspense fallback={<div className="mt-6 text-center text-sm text-gray-500">読み込み中...</div>}>
        <LoginForm />
      </Suspense>
      <p className="mt-4 text-center text-sm text-gray-600">
        はじめての方も上のいずれかでログインすると、そのまま新規登録できます
      </p>
    </>
  );
}

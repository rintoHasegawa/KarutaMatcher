'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { AUTH_MESSAGES } from '@/constants/messages';
import { ORG_NAME_MAX_LENGTH } from '@/constants/organization';
import { createClient } from '@/lib/supabase/client';

/** 認証済みユーザーがかるた会名を入力してマスター登録を完了するオンボーディングフォーム */
export function OnboardingForm() {
  const router = useRouter();

  const [orgName, setOrgName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // 作成用 loading とは別管理にし、別アカウント切替（ログアウト）の多重実行を防ぐ
  const [signingOut, setSigningOut] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (orgName.trim().length > ORG_NAME_MAX_LENGTH) {
      setError(`かるた会名は${ORG_NAME_MAX_LENGTH}文字以内で入力してください`);
      return;
    }

    setLoading(true);

    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgName: orgName.trim() }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error ?? '登録に失敗しました。時間をおいて再度お試しください');
        setLoading(false);
        return;
      }

      router.push('/matches');
      router.refresh();
    } catch (err) {
      console.error('Failed to create organization:', err);
      setError(AUTH_MESSAGES.networkError);
      setLoading(false);
    }
  }

  // かるた会を作らずに別の Google アカウント等でログインし直すための導線
  async function handleSignOut() {
    setSigningOut(true);
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6 space-y-4">
      {error && (
        <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>
      )}
      <div>
        <label htmlFor="orgName" className="block text-sm font-medium text-gray-700">
          かるた会名
        </label>
        <input
          id="orgName"
          type="text"
          required
          maxLength={ORG_NAME_MAX_LENGTH}
          value={orgName}
          onChange={(e) => setOrgName(e.target.value)}
          className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          placeholder="例: 東京かるた会"
        />
      </div>
      <button
        type="submit"
        disabled={loading || signingOut}
        className="w-full rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
      >
        {loading ? '作成中...' : 'かるた会を作成する'}
      </button>
      <div className="pt-2 text-center">
        <p className="text-xs text-gray-500">別の Google アカウントなどで始めたい場合</p>
        <button
          type="button"
          onClick={handleSignOut}
          disabled={loading || signingOut}
          className="mt-1 text-sm text-gray-600 hover:underline disabled:opacity-50"
        >
          {signingOut ? 'ログアウト中...' : '別のアカウントでログイン'}
        </button>
      </div>
    </form>
  );
}

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { PasswordInput } from '@/components/ui/PasswordInput';
import { ORG_NAME_MAX_LENGTH } from '@/constants/organization';

export default function SignupPage() {
  const router = useRouter();

  const [orgName, setOrgName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (password !== passwordConfirm) {
      setError('パスワードが一致しません');
      return;
    }

    if (orgName.trim().length > ORG_NAME_MAX_LENGTH) {
      setError(`かるた会名は${ORG_NAME_MAX_LENGTH}文字以内で入力してください`);
      return;
    }

    setLoading(true);

    const res = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgName: orgName.trim(), email, password }),
    });

    const data = await res.json();

    if (!res.ok) {
      setError(data.error ?? '登録に失敗しました');
      setLoading(false);
      return;
    }

    if (data.emailConfirmation) {
      setSuccess('確認メールを送信しました。メール内のリンクをクリックしてアカウントを有効化してください。');
      setLoading(false);
    } else {
      router.push('/matches');
      router.refresh();
    }
  }

  return (
    <>
      <h1 className="text-center text-2xl font-bold">新規登録</h1>
      <p className="mt-2 text-center text-sm text-gray-600">
        かるた会を作成してマスターとして管理
      </p>
      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        {error && (
          <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>
        )}
        {success && (
          <p className="rounded bg-green-50 px-3 py-2 text-sm text-green-600">{success}</p>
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
        <div>
          <label htmlFor="password" className="block text-sm font-medium text-gray-700">
            パスワード
          </label>
          <PasswordInput
            id="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="passwordConfirm" className="block text-sm font-medium text-gray-700">
            パスワード（確認）
          </label>
          <PasswordInput
            id="passwordConfirm"
            required
            minLength={6}
            value={passwordConfirm}
            onChange={(e) => setPasswordConfirm(e.target.value)}
            className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {loading ? '登録中...' : '登録する'}
        </button>
      </form>
      <p className="mt-4 text-center text-sm text-gray-600">
        すでにアカウントをお持ちの方は{' '}
        <Link href="/login" className="text-blue-600 hover:underline">
          ログイン
        </Link>
      </p>
    </>
  );
}

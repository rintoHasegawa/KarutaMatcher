'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { HELP_PATH } from '@/constants/help';
import { AI_CONNECTIONS_PATH } from '@/constants/mcp';
import { AUTH_MESSAGES } from '@/constants/messages';
import { orgPath } from '@/constants/org';
import { ORG_NAME_MAX_LENGTH } from '@/constants/organization';
import { useSubmitGuard } from '@/hooks/use-submit-guard';
import { createClient } from '@/lib/supabase/client';

type Membership = {
  id: string;
  name: string;
  role: string;
};

const ROLE_LABELS: Record<string, string> = {
  admin: '管理者',
  master: 'マスター',
  editor: '編集メンバー',
  viewer: '閲覧メンバー',
};

/**
 * かるた会一覧ハブ。所属するかるた会に入る導線と、新規作成フォームを提供する。
 * アクティブ org には依存しないため /api/organizations を直接叩く。
 */
export function OrganizationsHub({
  showAiConnections = false,
}: {
  /** AI 連携の画面へのリンクを出すか（MCP が有効なときだけ true） */
  showAiConnections?: boolean;
} = {}) {
  const router = useRouter();

  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(true);
  const [orgName, setOrgName] = useState('');
  const [error, setError] = useState('');
  // 作成は state だけだと再レンダリング前の連打（Enter キー連打含む）で二重作成されうるため同期ガードを使う
  const { submitting: creating, beginSubmit, endSubmit } = useSubmitGuard();
  const [signingOut, setSigningOut] = useState(false);

  const fetchMemberships = useCallback(async () => {
    const res = await fetch('/api/organizations');
    if (res.ok) {
      const data = await res.json();
      setMemberships(data);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void Promise.resolve().then(fetchMemberships);
  }, [fetchMemberships]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (orgName.trim().length > ORG_NAME_MAX_LENGTH) {
      setError(`かるた会名は${ORG_NAME_MAX_LENGTH}文字以内で入力してください`);
      return;
    }

    if (!beginSubmit()) return;

    try {
      const res = await fetch('/api/organizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgName: orgName.trim() }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error ?? '登録に失敗しました。時間をおいて再度お試しください');
        endSubmit();
        return;
      }

      // 成功時は endSubmit しない（遷移が完了するまで作成ボタンを無効のままにする）
      router.push(orgPath(data.id, '/matches'));
      router.refresh();
    } catch (err) {
      console.error('Failed to create organization:', err);
      setError(AUTH_MESSAGES.networkError);
      endSubmit();
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  const hasMemberships = memberships.length > 0;

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">かるた会</h1>
        <div className="flex items-center gap-4">
          <Link href={HELP_PATH} className="text-xs text-gray-500 hover:text-gray-700">
            ヘルプ
          </Link>
          {showAiConnections && (
            <Link href={AI_CONNECTIONS_PATH} className="text-xs text-gray-500 hover:text-gray-700">
              AI 連携
            </Link>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className="text-xs text-gray-500 hover:text-gray-700 disabled:opacity-50"
          >
            {signingOut ? 'ログアウト中...' : 'ログアウト'}
          </button>
        </div>
      </div>

      <div className="mt-6">
        <h2 className="text-sm font-medium text-gray-500">所属するかるた会</h2>
        {loading ? (
          <p className="mt-4 text-sm text-gray-500">読み込み中...</p>
        ) : hasMemberships ? (
          <ul className="mt-2 divide-y rounded border border-gray-200">
            {memberships.map((m) => (
              <li key={m.id} className="flex items-center justify-between px-4 py-3">
                <div>
                  <p className="font-medium text-gray-900">{m.name}</p>
                  <p className="text-xs text-gray-500">
                    {ROLE_LABELS[m.role] ?? m.role}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => router.push(orgPath(m.id, '/matches'))}
                  className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
                >
                  入る
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 rounded bg-gray-50 px-4 py-6 text-center text-sm text-gray-600">
            まだどのかるた会にも所属していません。下のフォームから新しく作成できます。
          </p>
        )}
      </div>

      <div className="mt-10">
        <h2 className="text-sm font-medium text-gray-500">かるた会を作成</h2>
        <p className="mt-1 text-xs text-gray-500">
          かるた会名を入力すると、あなたがマスターとして登録されます
        </p>
        <form onSubmit={handleCreate} className="mt-4 space-y-4">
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
            disabled={creating}
            className="w-full rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {creating ? '作成中...' : 'かるた会を作成する'}
          </button>
        </form>
      </div>
    </div>
  );
}

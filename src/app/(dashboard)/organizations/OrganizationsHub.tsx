'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { HELP_PATH } from '@/constants/help';
import { AI_CONNECTIONS_PATH } from '@/constants/mcp';
import { ORGANIZATION_MESSAGES } from '@/constants/messages';
import { orgPath } from '@/constants/org';
import { PRIVACY_CONTACT_EMAIL } from '@/constants/privacy';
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
 * かるた会一覧ハブ。所属するかるた会に入る導線を提供する。
 * かるた会の作成は運営だけが行うため、所属が無い人には招待の依頼と運営への連絡を案内する。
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const fetchMemberships = useCallback(async () => {
    try {
      const res = await fetch('/api/organizations');
      if (!res.ok) throw new Error(`status ${res.status}`);
      setMemberships(await res.json());
    } catch (err) {
      // 所属が無い人向けの案内（運営への連絡）を，取得できなかっただけの人に出さない
      console.error('Failed to fetch organizations:', err);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(fetchMemberships);
  }, [fetchMemberships]);

  async function handleSignOut() {
    setSigningOut(true);
    const supabase = createClient();
    // この端末のセッションだけを消す（既定の global は AI 連携のセッションまで消し，つなぎ直しが要るため）
    await supabase.auth.signOut({ scope: 'local' });
    router.push('/login');
    router.refresh();
  }

  const hasMemberships = memberships.length > 0;

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10">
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
        ) : loadFailed ? (
          <p className="mt-4 rounded bg-red-50 px-3 py-2 text-sm text-red-700">
            {ORGANIZATION_MESSAGES.fetchFailed}
          </p>
        ) : hasMemberships ? (
          <ul className="mt-2 divide-y rounded border border-gray-200 bg-white">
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
          <div className="mt-4 space-y-5 rounded bg-gray-50 px-4 py-6 text-sm text-gray-600">
            <p>まだどのかるた会にも入っていません。</p>
            <div>
              <h3 className="font-bold text-gray-900">かるた会に入りたい人</h3>
              <p className="mt-1">
                かるた会の先生や代表の人に、ログインに使ったメールアドレスを伝えて、招待してもらってください。
              </p>
            </div>
            <div>
              <h3 className="font-bold text-gray-900">新しくかるた会を始めたい人（代表の方）</h3>
              <p className="mt-1">
                運営（
                <a
                  href={`mailto:${PRIVACY_CONTACT_EMAIL}`}
                  className="break-all text-blue-600 underline"
                >
                  {PRIVACY_CONTACT_EMAIL}
                </a>
                ）に、かるた会の名前とログインに使ったメールアドレスを送ってください。
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

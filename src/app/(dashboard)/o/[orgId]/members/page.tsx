'use client';

import { useCallback, useEffect, useState } from 'react';

import { AUTH_MESSAGES, MEMBER_MESSAGES } from '@/constants/messages';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { useSession } from '@/contexts/auth-context';

type Member = {
  id: string;
  email: string;
  role: string;
  createdAt: string;
};

const ROLE_LABELS: Record<string, string> = {
  admin: '管理者',
  master: 'マスター',
  editor: '編集メンバー',
  viewer: '閲覧メンバー',
};

export default function MembersPage() {
  const session = useSession();
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [inviting, setInviting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const fetchMembers = useCallback(async () => {
    const res = await apiFetch('/api/members');
    if (res.ok) {
      const data = await res.json();
      setMembers(data);
    }
    setLoading(false);
  }, []);

  // マウント時の初回取得。effect 内で同期的に setState しないよう
  // マイクロタスクへ逃がす（リフェッチ用の fetchMembers 本体は変更しない）
  useEffect(() => {
    void Promise.resolve().then(fetchMembers);
  }, [fetchMembers]);

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setMessage('');
    setError('');
    setInviting(true);

    const res = await apiFetch('/api/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
    });

    const data = await res.json();

    if (!res.ok) {
      setError(data.error ?? '招待に失敗しました');
    } else {
      setMessage('招待メールを送信しました');
      setInviteEmail('');
      fetchMembers();
    }

    setInviting(false);
  }

  /**
   * 権限変更・削除の送信と結果の反映．404 は別の端末で既に外された等で一覧が古いだけなので取り直し，
   * それ以外の失敗は画面にエラーを表示する（以前は何も表示しなかった）
   */
  async function sendMemberChange(memberId: string, init: RequestInit, fallback: string) {
    setMessage('');
    setError('');
    try {
      const res = await apiFetch(`/api/members/${memberId}`, init);
      if (res.ok || res.status === 404) {
        fetchMembers();
      } else {
        setError(await readApiErrorMessage(res, fallback));
      }
    } catch (err) {
      console.error('Failed to update member:', err);
      setError(AUTH_MESSAGES.networkError);
    }
  }

  async function handleRoleChange(memberId: string, newRole: string) {
    await sendMemberChange(
      memberId,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: newRole }) },
      MEMBER_MESSAGES.roleChangeFailed,
    );
  }

  async function handleDelete(memberId: string) {
    if (!confirm('このメンバーを削除しますか？')) return;
    await sendMemberChange(memberId, { method: 'DELETE' }, MEMBER_MESSAGES.deleteFailed);
  }

  // master/admin 以外はアクセス不可
  if (session.role !== 'admin' && session.role !== 'master') {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">この機能にアクセスする権限がありません。</p>
      </div>
    );
  }

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <h1 className="text-xl font-bold">メンバー管理</h1>

      {/* 招待フォーム */}
      <form onSubmit={handleInvite} className="mt-6 flex items-end gap-3">
        <div className="flex-1">
          <label htmlFor="inviteEmail" className="block text-sm font-medium text-gray-700">
            メールアドレス
          </label>
          <input
            id="inviteEmail"
            type="email"
            required
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
            placeholder="member@example.com"
          />
        </div>
        <div>
          <label htmlFor="inviteRole" className="block text-sm font-medium text-gray-700">
            権限
          </label>
          <select
            id="inviteRole"
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}
            className="mt-1 block rounded border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
            <option value="editor">編集メンバー</option>
            <option value="viewer">閲覧メンバー</option>
          </select>
        </div>
        <button
          type="submit"
          disabled={inviting}
          className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {inviting ? '送信中...' : '招待する'}
        </button>
      </form>

      {message && <p className="mt-2 text-sm text-green-600">{message}</p>}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      {/* メンバー一覧 */}
      <div className="mt-8">
        <h2 className="text-sm font-medium text-gray-500">メンバー一覧</h2>
        {loading ? (
          <p className="mt-4 text-sm text-gray-500">読み込み中...</p>
        ) : (
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="border-b text-left text-gray-500">
                <th className="py-2">メールアドレス</th>
                <th className="py-2">権限</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id} className="border-b">
                  <td className="break-all py-2 pr-2">{member.email}</td>
                  <td className="py-2">
                    {member.id === session.userId || member.role === 'master' || member.role === 'admin' ? (
                      <span>{ROLE_LABELS[member.role] ?? member.role}</span>
                    ) : (
                      <select
                        value={member.role}
                        onChange={(e) => handleRoleChange(member.id, e.target.value)}
                        className="rounded border border-gray-300 px-2 py-1 text-sm"
                      >
                        <option value="editor">編集メンバー</option>
                        <option value="viewer">閲覧メンバー</option>
                      </select>
                    )}
                  </td>
                  <td className="py-2 pl-3 text-right">
                    {member.id !== session.userId &&
                      member.role !== 'master' &&
                      member.role !== 'admin' && (
                        <button
                          onClick={() => handleDelete(member.id)}
                          className="whitespace-nowrap text-xs text-red-500 hover:text-red-700"
                        >
                          削除
                        </button>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

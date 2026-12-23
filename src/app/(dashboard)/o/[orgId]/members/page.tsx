'use client';

import { useCallback, useEffect, useState } from 'react';

import { playersApiPath } from '@/constants/api';
import { AUTH_MESSAGES, MEMBER_MESSAGES } from '@/constants/messages';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { useSession } from '@/contexts/auth-context';
import type { Player } from '@/types/tables';

type Member = {
  id: string;
  email: string;
  role: string;
  createdAt: string;
  /** 結びついた選手（未設定なら null） */
  playerId: string | null;
  playerName: string | null;
};

const UNLINKED_LABEL = '未設定';

const ROLE_LABELS: Record<string, string> = {
  admin: '管理者',
  master: 'マスター',
  editor: '編集メンバー',
  viewer: '閲覧メンバー',
};

export default function MembersPage() {
  const session = useSession();
  const [members, setMembers] = useState<Member[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [playersLoaded, setPlayersLoaded] = useState(false);
  const [playersError, setPlayersError] = useState('');
  const [loading, setLoading] = useState(true);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [invitePlayerId, setInvitePlayerId] = useState('');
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

  const canManage = session.role === 'admin' || session.role === 'master';

  const fetchPlayers = useCallback(async () => {
    try {
      const res = await apiFetch(playersApiPath());
      if (!res.ok) throw new Error(`status ${res.status}`);
      setPlayers(await res.json());
      setPlayersLoaded(true);
    } catch (err) {
      console.error('Failed to fetch players:', err);
      setPlayersError(MEMBER_MESSAGES.playersFetchFailed);
    }
  }, []);

  // マウント時の初回取得。effect 内で同期的に setState しないよう
  // マイクロタスクへ逃がす（リフェッチ用の fetchMembers 本体は変更しない）
  useEffect(() => {
    void Promise.resolve().then(fetchMembers);
  }, [fetchMembers]);

  useEffect(() => {
    if (canManage) void Promise.resolve().then(fetchPlayers);
  }, [canManage, fetchPlayers]);

  // 選手 1 人に結びつくアカウントは 1 つだけなので，他のメンバーの選手は選択肢に出さない
  const linkedPlayerIds = new Set(members.map((m) => m.playerId));
  const linkablePlayers = players.filter((p) => !p.is_guest);
  const freePlayers = linkablePlayers.filter((p) => !linkedPlayerIds.has(p.id));
  // 招待で選んだ後に一覧で別のメンバーに設定した選手は，選んでいない扱いに戻す
  const selectedInvitePlayerId = freePlayers.some((p) => p.id === invitePlayerId) ? invitePlayerId : '';

  /** マスター・管理者の選手は本人だけが設定できる（API と同じ） */
  function canSetPlayer(member: Member) {
    return member.id === session.userId || (member.role !== 'master' && member.role !== 'admin');
  }

  const unlinkedMembers = members.filter((m) => !m.playerId);

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setMessage('');
    setError('');
    setInviting(true);

    try {
      const res = await apiFetch('/api/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: inviteEmail, role: inviteRole, playerId: selectedInvitePlayerId }),
      });

      if (!res.ok) {
        setError(await readApiErrorMessage(res, MEMBER_MESSAGES.inviteFailed));
        return;
      }

      const data = await res.json();
      setMessage(data.invited ? MEMBER_MESSAGES.invited : MEMBER_MESSAGES.added);
      setInviteEmail('');
      setInvitePlayerId('');
      fetchMembers();
    } catch (err) {
      console.error('Failed to invite member:', err);
      setError(AUTH_MESSAGES.networkError);
    } finally {
      setInviting(false);
    }
  }

  /**
   * 権限変更・選手の設定・削除の送信と結果の反映．404 は別の端末で既に外された等で一覧が古いだけなので取り直し，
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

  async function handlePlayerChange(memberId: string, playerId: string) {
    await sendMemberChange(
      memberId,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: playerId || null }),
      },
      MEMBER_MESSAGES.playerChangeFailed,
    );
  }

  async function handleDelete(memberId: string) {
    if (!confirm('このメンバーを削除しますか？')) return;
    await sendMemberChange(memberId, { method: 'DELETE' }, MEMBER_MESSAGES.deleteFailed);
  }

  // master/admin 以外はアクセス不可
  if (!canManage) {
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
      <form onSubmit={handleInvite} className="mt-6 flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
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
        <div>
          <label htmlFor="invitePlayer" className="block text-sm font-medium text-gray-700">
            選手
          </label>
          <select
            id="invitePlayer"
            required
            value={selectedInvitePlayerId}
            onChange={(e) => setInvitePlayerId(e.target.value)}
            className="mt-1 block max-w-48 rounded border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
            <option value="">選んでください</option>
            {freePlayers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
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

      <p className="mt-2 text-xs text-gray-500">
        招待する人がどの選手かを選びます（ゲストは選べません）。選手名は、変更履歴や「この画面を開いています」の表示に使われます。
      </p>
      {playersLoaded && freePlayers.length === 0 && (
        <p className="mt-2 text-sm text-amber-700">
          選べる選手がいません。先に「選手管理」で選手を登録してください。
        </p>
      )}
      {playersError && <p className="mt-2 text-sm text-red-600">{playersError}</p>}

      {message && <p className="mt-2 text-sm text-green-600">{message}</p>}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      {/* メンバー一覧 */}
      <div className="mt-8">
        <h2 className="text-sm font-medium text-gray-500">メンバー一覧</h2>
        {!loading && unlinkedMembers.length > 0 && (
          <p
            role="status"
            className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
          >
            選手が未設定のメンバーがいます（{unlinkedMembers.length} 人）。一覧の「選手」で、だれのアカウントかを選んでください。
            {unlinkedMembers.some((m) => !canSetPlayer(m)) && 'ほかのマスター・管理者の選手は、本人が設定します。'}
          </p>
        )}
        {loading ? (
          <p className="mt-4 text-sm text-gray-500">読み込み中...</p>
        ) : (
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="border-b text-left text-gray-500">
                <th className="py-2">メールアドレス</th>
                <th className="py-2 pr-2">選手</th>
                <th className="py-2">権限</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id} className="border-b">
                  <td className="break-all py-2 pr-2">{member.email}</td>
                  <td className="py-2 pr-2">
                    {canSetPlayer(member) ? (
                      <select
                        aria-label={`${member.email} の選手`}
                        value={member.playerId ?? ''}
                        onChange={(e) => handlePlayerChange(member.id, e.target.value)}
                        className={`w-full max-w-40 rounded border px-2 py-1 text-sm ${
                          member.playerId ? 'border-gray-300' : 'border-amber-400 bg-amber-50'
                        }`}
                      >
                        <option value="">{UNLINKED_LABEL}</option>
                        {/* 今の選手は，選手の一覧を読み込む前・取得に失敗したときも名前を出す */}
                        {member.playerId && !linkablePlayers.some((p) => p.id === member.playerId) && (
                          <option value={member.playerId}>{member.playerName}</option>
                        )}
                        {linkablePlayers
                          .filter((p) => p.id === member.playerId || !linkedPlayerIds.has(p.id))
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                      </select>
                    ) : (
                      <span>{member.playerName ?? UNLINKED_LABEL}</span>
                    )}
                  </td>
                  <td className="py-2">
                    {member.id === session.userId || member.role === 'master' || member.role === 'admin' ? (
                      <span>{ROLE_LABELS[member.role] ?? member.role}</span>
                    ) : (
                      <select
                        aria-label={`${member.email} の権限`}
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

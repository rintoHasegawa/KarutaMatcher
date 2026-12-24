'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useRouter } from 'next/navigation';

import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { playersApiPath } from '@/constants/api';
import { AUTH_MESSAGES, MEMBER_MESSAGES } from '@/constants/messages';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { orgPath } from '@/constants/org';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { useSession } from '@/contexts/auth-context';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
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

/** 確認を待っている権限の変更（マスターへの昇格・マスターからの降格） */
type PendingRoleChange = { member: Member; newRole: string };

export default function MembersPage() {
  const router = useRouter();
  const session = useSession();
  const [members, setMembers] = useState<Member[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [playersLoaded, setPlayersLoaded] = useState(false);
  const [playersError, setPlayersError] = useState('');
  /** 一覧の状態．failed は，一覧を一度も表示できないまま取得に失敗したとき */
  const [listState, setListState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [invitePlayerId, setInvitePlayerId] = useState('');
  const [inviting, setInviting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pendingRoleChange, setPendingRoleChange] = useState<PendingRoleChange | null>(null);
  const [savingRole, setSavingRole] = useState(false);
  /** 最後に操作した権限のプルダウン */
  const lastRoleSelectRef = useRef<HTMLSelectElement | null>(null);

  /** 最後に始めた一覧の取得の番号．遅れて届いた古い一覧で，新しい表示を上書きしないために使う */
  const latestFetchRef = useRef(0);

  /**
   * 一覧の取得（変更の送信後の取り直しにも使う）．失敗しても例外は投げない．
   * 表示済みの一覧の取り直しに失敗したときは，一覧も画面のエラーも変えない（変更の結果・拒否された理由の表示を残すため）
   */
  const fetchMembers = useCallback(async () => {
    const fetchId = ++latestFetchRef.current;
    // 古い取得が先に終わっても「読み込み中」を消さない（最新の一覧が届く前に空の表やエラーが出るため）
    const isLatest = () => fetchId === latestFetchRef.current;
    try {
      const res = await apiFetch('/api/members');
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = await res.json();
      if (!isLatest()) return;
      setMembers(data);
      setListState('loaded');
    } catch (err) {
      console.error('Failed to fetch members:', err);
      if (isLatest()) setListState((prev) => (prev === 'loaded' ? prev : 'failed'));
    }
  }, []);

  // 反映を待つ間プルダウンを無効にするとフォーカスが外れるため，元のプルダウンに戻す
  // （待つ間に利用者がほかの場所へ移っていたら動かさない）
  useEffect(() => {
    if (savingRole || document.activeElement !== document.body) return;
    lastRoleSelectRef.current?.focus({ preventScroll: true });
  }, [savingRole]);

  const canManage = session.role === 'admin' || session.role === 'master';

  const fetchPlayers = useCallback(async () => {
    try {
      const res = await apiFetch(playersApiPath());
      if (!res.ok) throw new Error(`status ${res.status}`);
      setPlayers(await res.json());
      setPlayersLoaded(true);
      setPlayersError('');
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

  // ほかの人の変更を反映する（招待フォームの入力途中の内容はそのまま残る）
  useRealtimeRefresh(['memberships', 'players'], () => {
    if (!canManage) return;
    void fetchMembers();
    void fetchPlayers();
  });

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

  const masterCount = members.filter((m) => m.role === 'master').length;

  /**
   * 管理者の権限は変えられない．マスターが 1 人だけなら，その人の権限も変えられない
   * （0 人になるとメンバーを管理できなくなるため．同時操作ですれ違った分は API が拒否する）
   */
  function canChangeRole(member: Member) {
    if (member.role === 'admin') return false;
    return member.role !== 'master' || masterCount > 1;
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
        if (res.status === 409 || res.status === 403) await refreshAfterRejection();
        return;
      }

      const data = await res.json();
      setMessage(data.invited ? MEMBER_MESSAGES.invited : MEMBER_MESSAGES.added);
      setInviteEmail('');
      setInvitePlayerId('');
      await fetchMembers();
    } catch (err) {
      console.error('Failed to invite member:', err);
      setError(AUTH_MESSAGES.networkError);
    } finally {
      setInviting(false);
    }
  }

  /**
   * 変更を拒否された後に，一覧と自分の権限（レイアウトがサーバーで決めて配る．ヘッダーの表示にも使う）を取り直す．
   * 一覧の取り直しに失敗しても，拒否された理由の表示を残すためエラーは書き換えない
   */
  async function refreshAfterRejection() {
    router.refresh();
    await fetchMembers();
  }

  /**
   * 権限変更・選手の設定・削除の送信と結果の反映．404 は別の端末で既に外された等で一覧が古いだけなので取り直し，
   * それ以外の失敗は画面にエラーを表示する（以前は何も表示しなかった）．
   * 409・403 は，ほかの人の変更で一覧や自分の権限が古いことがあるため，エラーを出したうえで取り直す
   * @param onSuccess - 成功したときに，一覧の取り直しの代わりに行う処理
   */
  async function sendMemberChange(
    memberId: string,
    init: RequestInit,
    fallback: string,
    onSuccess: () => void | Promise<void> = fetchMembers,
  ) {
    setMessage('');
    setError('');
    try {
      const res = await apiFetch(`/api/members/${memberId}`, init);
      if (res.ok) {
        await onSuccess();
      } else if (res.status === 404) {
        await fetchMembers();
      } else {
        setError(await readApiErrorMessage(res, fallback));
        if (res.status === 409 || res.status === 403) await refreshAfterRejection();
      }
    } catch (err) {
      console.error('Failed to update member:', err);
      setError(AUTH_MESSAGES.networkError);
    }
  }

  /**
   * 自分がマスターを降りると，この画面（とメンバーの API）を使えなくなるため，全員が開ける対戦履歴へ移る．
   * 権限はレイアウトがサーバーで決めて配っており，画面の移動だけでは変わらないので取り直す
   */
  function leaveAfterStepDown() {
    router.replace(orgPath(session.orgId, '/history'));
    router.refresh();
  }

  /**
   * 一覧に反映されるまで権限のプルダウンを止める（反映前に続けて変えると，古い権限を API に照合させてしまい，
   * 自分の変更なのに「ほかの人が変更した」と拒否されるため）
   * @param member - 操作したときに画面に出ていた行（確認の要否を決めた権限を API に照合させる）
   */
  async function changeRole(member: Member, newRole: string) {
    setSavingRole(true);
    await sendMemberChange(
      member.id,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: newRole, currentRole: member.role }),
      },
      MEMBER_MESSAGES.roleChangeFailed,
      member.id === session.userId ? leaveAfterStepDown : () => applyRoleChange(member.id, newRole),
    );
    setSavingRole(false);
  }

  /** 取り直しに失敗しても古い権限が残らないよう，手元の一覧にも反映しておく */
  async function applyRoleChange(memberId: string, newRole: string) {
    setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, role: newRole } : m)));
    await fetchMembers();
  }

  /** マスターが関わる変更は，メンバー管理の権限そのものを渡す・外すことになるため確認を挟む */
  async function handleRoleSelect(member: Member, newRole: string) {
    if (newRole === 'master' || member.role === 'master') {
      setPendingRoleChange({ member, newRole });
      return;
    }
    await changeRole(member, newRole);
  }

  async function handleConfirmRoleChange() {
    if (!pendingRoleChange) return;
    const { member, newRole } = pendingRoleChange;
    setPendingRoleChange(null);
    await changeRole(member, newRole);
  }

  /** 確認ダイアログの文言（昇格・ほかのマスターの降格・自分がマスターを降りる） */
  function roleChangeDialog() {
    if (!pendingRoleChange) return { title: '', message: '', confirmLabel: '' };
    const { member, newRole } = pendingRoleChange;
    if (newRole === 'master') {
      return {
        title: 'マスターに変更',
        message: `${member.email} をマスターにしますか？この人は、あなたを含むほかのマスターの権限も変更できるようになります。`,
        confirmLabel: 'マスターにする',
      };
    }
    const roleLabel = ROLE_LABELS[newRole];
    if (member.id === session.userId) {
      return {
        title: 'マスターを降りる',
        message: `自分の権限を${roleLabel}に変更しますか？メンバーの管理などができなくなります。マスターに戻るには、ほかのマスターに変更してもらう必要があります。`,
        confirmLabel: 'マスターを降りる',
      };
    }
    return {
      title: 'マスターから変更',
      message: `${member.email} の権限をマスターから${roleLabel}に変更しますか？メンバーの管理などができなくなります。`,
      confirmLabel: '変更する',
    };
  }

  const roleDialog = roleChangeDialog();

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
      {playersError && <p className="mt-2 text-sm text-red-700">{playersError}</p>}

      {message && <p className="mt-2 text-sm text-green-600">{message}</p>}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}

      {/* メンバー一覧 */}
      <div className="mt-8">
        <h2 className="text-sm font-medium text-gray-500">メンバー一覧</h2>
        {listState === 'loaded' && unlinkedMembers.length > 0 && (
          <p
            role="status"
            className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
          >
            選手が未設定のメンバーがいます（{unlinkedMembers.length} 人）。一覧の「選手」で、だれのアカウントかを選んでください。
            {unlinkedMembers.some((m) => !canSetPlayer(m)) && 'ほかのマスター・管理者の選手は、本人が設定します。'}
          </p>
        )}
        {listState === 'loading' && <p className="mt-4 text-sm text-gray-500">読み込み中...</p>}
        {listState === 'failed' && (
          <p role="alert" className="mt-4 text-sm text-red-700">
            {MEMBER_MESSAGES.fetchFailed}
          </p>
        )}
        {listState === 'loaded' && (
          <table className="mt-2 w-full bg-white text-sm">
            <thead>
              <tr className="border-b text-left text-gray-500">
                <th className="py-2 pl-2 pr-2 sm:pl-3">メールアドレス</th>
                <th className="py-2 pr-2">選手</th>
                <th className="py-2">権限</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id} className="border-b">
                  <td className="break-all py-2 pl-2 pr-2 sm:pl-3">{member.email}</td>
                  <td className="py-2 pr-2">
                    {canSetPlayer(member) ? (
                      <select
                        aria-label={`${member.email} の選手`}
                        value={member.playerId ?? ''}
                        onChange={(e) => handlePlayerChange(member.id, e.target.value)}
                        className={`w-full min-w-20 max-w-40 rounded border px-2 py-1 text-sm ${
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
                    {!canChangeRole(member) ? (
                      <span>{ROLE_LABELS[member.role] ?? member.role}</span>
                    ) : (
                      <select
                        aria-label={`${member.email} の権限`}
                        value={member.role}
                        disabled={savingRole}
                        onChange={(e) => {
                          lastRoleSelectRef.current = e.currentTarget;
                          handleRoleSelect(member, e.target.value);
                        }}
                        className="rounded border border-gray-300 px-2 py-1 text-sm disabled:opacity-50"
                      >
                        <option value="master">マスター</option>
                        <option value="editor">編集メンバー</option>
                        <option value="viewer">閲覧メンバー</option>
                      </select>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right sm:px-3">
                    {member.id !== session.userId &&
                      member.role !== 'master' &&
                      member.role !== 'admin' && (
                        <button
                          onClick={() => handleDelete(member.id)}
                          className="whitespace-nowrap text-xs text-red-700 hover:text-red-800"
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

      <ConfirmDialog
        open={pendingRoleChange !== null}
        title={roleDialog.title}
        message={<span className="break-words">{roleDialog.message}</span>}
        confirmLabel={roleDialog.confirmLabel}
        confirmVariant="primary"
        onConfirm={handleConfirmRoleChange}
        onCancel={() => setPendingRoleChange(null)}
      />
    </div>
  );
}

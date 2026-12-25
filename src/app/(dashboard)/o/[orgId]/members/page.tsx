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
import { InviteForm, type InviteRole } from '@/features/member-management/components/InviteForm';
import { MemberTable } from '@/features/member-management/components/MemberTable';
import { canSetPlayer } from '@/features/member-management/utils/member-permissions';
import { roleChangeDialog } from '@/features/member-management/utils/role-change-dialog';
import type { Member, PendingRoleChange } from '@/features/member-management/utils/types';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import type { Player } from '@/types/tables';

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
  const [inviteRole, setInviteRole] = useState<InviteRole>('editor');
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

  const roleDialog = roleChangeDialog(pendingRoleChange, session.userId);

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
      <InviteForm
        email={inviteEmail}
        role={inviteRole}
        playerId={selectedInvitePlayerId}
        players={freePlayers}
        inviting={inviting}
        onEmailChange={setInviteEmail}
        onRoleChange={setInviteRole}
        onPlayerChange={setInvitePlayerId}
        onSubmit={handleInvite}
      />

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
            {unlinkedMembers.some((m) => !canSetPlayer(m, session.userId)) && 'ほかのマスター・管理者の選手は、本人が設定します。'}
          </p>
        )}
        {listState === 'loading' && <p className="mt-4 text-sm text-gray-500">読み込み中...</p>}
        {listState === 'failed' && (
          <p role="alert" className="mt-4 text-sm text-red-700">
            {MEMBER_MESSAGES.fetchFailed}
          </p>
        )}
        {listState === 'loaded' && (
          <MemberTable
            members={members}
            players={linkablePlayers}
            currentUserId={session.userId}
            savingRole={savingRole}
            onPlayerChange={handlePlayerChange}
            onRoleSelect={(member, newRole, select) => {
              lastRoleSelectRef.current = select;
              void handleRoleSelect(member, newRole);
            }}
            onDelete={handleDelete}
          />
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

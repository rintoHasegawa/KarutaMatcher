import { ROLE_LABELS } from '@/constants/role';
import type { Player } from '@/types/tables';

import { canSetPlayer } from '../utils/member-permissions';
import type { Member } from '../utils/types';

const UNLINKED_LABEL = '未設定';

type MemberTableProps = {
  members: Member[];
  /** メンバーに結びつけられる選手（ゲストを除く） */
  players: Player[];
  /** 操作している人のユーザー ID */
  currentUserId: string;
  /** 権限の変更を反映している間は，全員の権限のプルダウンを止める */
  savingRole: boolean;
  onPlayerChange: (memberId: string, playerId: string) => void;
  /** select は操作したプルダウン（反映の後にフォーカスを戻すために渡す） */
  onRoleSelect: (member: Member, newRole: string, select: HTMLSelectElement) => void;
  onDelete: (memberId: string) => void;
};

/** メンバー一覧の表（選手の設定・権限の変更・削除の操作を提供する） */
export function MemberTable({
  members,
  players,
  currentUserId,
  savingRole,
  onPlayerChange,
  onRoleSelect,
  onDelete,
}: MemberTableProps) {
  const linkedPlayerIds = new Set(members.map((m) => m.playerId));
  const masterCount = members.filter((m) => m.role === 'master').length;

  /**
   * 管理者の権限は変えられない．マスターが 1 人だけなら，その人の権限も変えられない
   * （0 人になるとメンバーを管理できなくなるため．同時操作ですれ違った分は API が拒否する）
   */
  function canChangeRole(member: Member) {
    if (member.role === 'admin') return false;
    return member.role !== 'master' || masterCount > 1;
  }

  return (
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
              {canSetPlayer(member, currentUserId) ? (
                <select
                  aria-label={`${member.email} の選手`}
                  value={member.playerId ?? ''}
                  onChange={(e) => onPlayerChange(member.id, e.target.value)}
                  className={`w-full min-w-20 max-w-40 rounded border px-2 py-1 text-sm ${
                    member.playerId ? 'border-gray-300' : 'border-amber-400 bg-amber-50'
                  }`}
                >
                  <option value="">{UNLINKED_LABEL}</option>
                  {/* 今の選手は，選手の一覧を読み込む前・取得に失敗したときも名前を出す */}
                  {member.playerId && !players.some((p) => p.id === member.playerId) && (
                    <option value={member.playerId}>{member.playerName}</option>
                  )}
                  {players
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
                  onChange={(e) => onRoleSelect(member, e.target.value, e.currentTarget)}
                  className="rounded border border-gray-300 px-2 py-1 text-sm disabled:opacity-50"
                >
                  <option value="master">{ROLE_LABELS.master}</option>
                  <option value="editor">{ROLE_LABELS.editor}</option>
                  <option value="viewer">{ROLE_LABELS.viewer}</option>
                </select>
              )}
            </td>
            <td className="px-2 py-2 text-right sm:px-3">
              {member.id !== currentUserId &&
                member.role !== 'master' &&
                member.role !== 'admin' && (
                  <button
                    onClick={() => onDelete(member.id)}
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
  );
}

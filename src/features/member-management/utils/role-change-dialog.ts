import { ROLE_LABELS } from '@/constants/role';

import type { PendingRoleChange } from './types';

type RoleChangeDialog = { title: string; message: string; confirmLabel: string };

/**
 * 権限変更の確認ダイアログの文言（昇格・ほかのマスターの降格・自分がマスターを降りる）
 * @param pending - 確認を待っている変更（無ければ空の文言を返す）
 * @param currentUserId - 操作している人のユーザー ID
 */
export function roleChangeDialog(pending: PendingRoleChange | null, currentUserId: string): RoleChangeDialog {
  if (!pending) return { title: '', message: '', confirmLabel: '' };
  const { member, newRole } = pending;
  if (newRole === 'master') {
    return {
      title: 'マスターに変更',
      message: `${member.email} をマスターにしますか？この人は、あなたを含むほかのマスターの権限も変更できるようになります。`,
      confirmLabel: 'マスターにする',
    };
  }
  const roleLabel = ROLE_LABELS[newRole];
  if (member.id === currentUserId) {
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

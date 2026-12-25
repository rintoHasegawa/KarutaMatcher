import type { Member } from './types';

/**
 * マスター・管理者の選手は本人だけが設定できる（API と同じ）
 * @param currentUserId - 操作している人のユーザー ID
 */
export function canSetPlayer(member: Member, currentUserId: string): boolean {
  return member.id === currentUserId || (member.role !== 'master' && member.role !== 'admin');
}

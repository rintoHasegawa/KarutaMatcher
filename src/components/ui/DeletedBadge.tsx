import { DELETED_PLAYER_LABEL } from '@/constants/player';

export function DeletedBadge() {
  return <span className="ml-1 text-xs text-gray-400">{DELETED_PLAYER_LABEL}</span>;
}

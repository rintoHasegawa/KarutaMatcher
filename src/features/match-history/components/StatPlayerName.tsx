import { DELETED_PLAYER_LABEL } from '@/constants/player';

/** 選手名を表示する（削除済みの場合は対戦履歴の一覧と同じく表記を付けてグレーにする） */
export function StatPlayerName({ name, deleted }: { name: string; deleted: boolean }) {
  if (deleted) {
    return <span className="text-gray-400">{name}{DELETED_PLAYER_LABEL}</span>;
  }
  return <>{name}</>;
}

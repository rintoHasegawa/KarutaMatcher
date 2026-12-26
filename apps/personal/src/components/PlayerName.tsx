import { DELETED_PLAYER_LABEL } from '@/constants/player';
import { UNKNOWN_PLAYER_NAME } from '@personal/constants/records';
import type { Opponent } from '@personal/types/records';

/** 相手の名前（削除済みの表記は途中で折り返さない） */
export function PlayerName({ opponent }: { opponent: Opponent | undefined }) {
  return (
    <>
      {opponent?.name ?? UNKNOWN_PLAYER_NAME}
      {opponent?.deleted && (
        <>
          {' '}
          <span className="inline-block text-xs font-normal whitespace-nowrap text-gray-500">
            {DELETED_PLAYER_LABEL}
          </span>
        </>
      )}
    </>
  );
}

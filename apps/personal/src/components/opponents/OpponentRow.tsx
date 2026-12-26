'use client';

import { PlayerName } from '@personal/components/PlayerName';
import { ResultBar } from '@personal/components/ResultBar';
import { ScreenLink } from '@personal/components/ScreenLink';
import { WinLossRate } from '@personal/components/WinLossRate';
import { opponentPath } from '@personal/constants/routes';
import { useRecords } from '@personal/contexts/records-context';
import type { OpponentSummary } from '@personal/utils/opponents';

/** 相手 1 人の行（押すとその相手との対戦の画面へ） */
export function OpponentRow({ item: { opponent, summary } }: { item: OpponentSummary }) {
  const { records } = useRecords();
  // 別の会の同じ名前の人と見分けられるようにする
  const clubName =
    records.clubs.length > 1
      ? records.clubs.find((club) => club.id === opponent.clubId)?.name
      : undefined;
  return (
    <ScreenLink href={opponentPath(opponent.id)} className="flex items-center gap-3 py-3">
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 font-medium wrap-anywhere">
            <PlayerName opponent={opponent} />
          </span>
          <WinLossRate summary={summary} />
        </span>
        {clubName && <span className="block text-xs text-gray-500">{clubName}</span>}
        <span className="mt-1.5 block">
          <ResultBar summary={summary} />
        </span>
      </span>
      <span aria-hidden="true" className="text-gray-400">
        ›
      </span>
    </ScreenLink>
  );
}

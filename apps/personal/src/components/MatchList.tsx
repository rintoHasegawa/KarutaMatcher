'use client';

import { RankBadge } from '@/components/ui/RankBadge';
import { mapById } from '@/utils/collection';
import { opponentPath } from '@personal/constants/routes';
import { useRecords } from '@personal/contexts/records-context';
import type { MatchRecord, RestRecord } from '@personal/types/records';
import { formatCardDiff, formatDate } from '@personal/utils/format';

import { PlayerName } from './PlayerName';
import { ResultMark } from './ResultMark';
import { ScreenLink } from './ScreenLink';

/** 対戦（と休み）を 1 件 1 行で並べる */
export function MatchList({
  matches,
  rests = [],
  showDateOnly = false,
}: {
  matches: MatchRecord[];
  rests?: RestRecord[];
  /** 相手が 1 人に決まっている一覧で，相手の名前の代わりに日付を主に出す */
  showDateOnly?: boolean;
}) {
  const { records } = useRecords();
  const opponents = mapById(records.opponents);
  const clubs = mapById(records.clubs);
  // 1 つの会にしか結びついていなければ，会の名前は出さない
  const clubNameOf = (clubId: string) =>
    records.clubs.length > 1 ? clubs.get(clubId)?.name : undefined;

  return (
    <ul className="divide-y divide-gray-200">
      {matches.map((match) => {
        const opponent = opponents.get(match.opponentId);
        const details = [
          `第${match.matchNo}試合`,
          clubNameOf(match.clubId),
          match.teamMatchLabel && `団体戦: ${match.teamMatchLabel}`,
        ].filter(Boolean);
        return (
          <li key={match.id} className="flex items-center gap-3 py-2">
            <ResultMark result={match.result} />
            <div className="min-w-0 flex-1">
              <div className={`flex items-center gap-x-2 ${showDateOnly ? 'flex-wrap' : ''}`}>
                {showDateOnly ? (
                  <span className="font-medium whitespace-nowrap">{formatDate(match.date)}</span>
                ) : (
                  <ScreenLink
                    href={opponentPath(match.opponentId)}
                    className="flex min-h-11 min-w-0 items-center font-medium text-accent"
                  >
                    <span className="min-w-0 wrap-anywhere">
                      <PlayerName opponent={opponent} />
                    </span>
                  </ScreenLink>
                )}
                <RankBadge rank={match.opponentRank} className="shrink-0" />
              </div>
              <p className="text-xs leading-5 wrap-anywhere text-gray-500">{details.join('・')}</p>
              {match.note && (
                <p className="text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-gray-600">
                  {match.note}
                </p>
              )}
            </div>
            <span className="shrink-0 text-right text-sm tabular-nums">
              {match.cardDiff !== null ? (
                <span className="font-bold">{formatCardDiff(match.cardDiff, match.result)}</span>
              ) : (
                <span className="text-xs text-gray-500">
                  {match.result === 'unrecorded' ? '未記録' : '枚数差なし'}
                </span>
              )}
            </span>
          </li>
        );
      })}
      {rests.map((rest) => (
        <li key={rest.id} className="flex items-center gap-3 py-2 text-sm text-gray-600">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gray-300 text-xs">
            休み
          </span>
          {[`第${rest.matchNo}試合`, clubNameOf(rest.clubId)].filter(Boolean).join('・')}
        </li>
      ))}
    </ul>
  );
}

'use client';

import { useState, useMemo } from 'react';

import { LockIcon, UnlockIcon } from '@/components/icons/LockIcon';
import { RoleGuard } from '@/components/ui/RoleGuard';

import type { MatchWithPlayers } from '../utils/types';
import type { RestPlayerMap } from '../hooks/use-match-history-page';

type GroupMode = 'match' | 'date';

type MatchHistoryTableProps = {
  matches: MatchWithPlayers[];
  restPlayerMap?: RestPlayerMap;
  isFiltered: boolean;
  onToggleLock?: (date: string, matchNo: number, isLocked: boolean) => Promise<void>;
};

/** 試合グループ（日付 + 試合番号でまとめた単位） */
type MatchGroup = {
  key: string;
  date: string;
  matchNo: number;
  participantCount: number;
  matches: MatchWithPlayers[];
};

/** 日ごとグループ */
type DateGroup = {
  date: string;
  matchCount: number;
  participantCount: number;
  matchGroups: MatchGroup[];
};

/** 選手名を表示する（削除済みの場合はグレーアウト、勝者の場合はハイライト） */
function PlayerName({
  name,
  deletedAt,
  isWinner,
}: {
  name: string;
  deletedAt: string | null | undefined;
  isWinner?: boolean;
}) {
  if (deletedAt) {
    return <span className={`text-gray-400 ${isWinner ? 'rounded bg-green-100 px-1' : ''}`}>{name}(削除済み)</span>;
  }
  if (isWinner) {
    return <span className="rounded bg-green-100 px-1 font-medium text-green-700">{name}</span>;
  }
  return <span>{name}</span>;
}

/** ペア行（表示のみ） */
function MatchRow({ match }: { match: MatchWithPlayers }) {
  return (
    <tr className="border-b hover:bg-gray-50">
      <td className="px-3 py-2 text-center">
        <PlayerName name={match.player1?.name ?? '不明'} deletedAt={match.player1?.deleted_at} isWinner={match.winner_id === match.player1_id} />
      </td>
      <td className="px-3 py-2 text-center">{match.card_diff !== null ? match.card_diff : '-'}</td>
      <td className="px-3 py-2 text-center">
        <PlayerName name={match.player2?.name ?? '不明'} deletedAt={match.player2?.deleted_at} isWinner={match.winner_id === match.player2_id} />
      </td>
      <td className="max-w-[120px] truncate px-3 py-2 text-gray-500">{match.note || '-'}</td>
    </tr>
  );
}

/** ペア詳細テーブルのヘッダー */
function PairTableHead() {
  return (
    <thead>
      <tr className="border-b bg-gray-50 text-left text-gray-600">
        <th className="w-[11rem] px-3 py-2 text-center">選手1</th>
        <th className="w-16 px-3 py-2 text-center">枚差</th>
        <th className="w-[11rem] px-3 py-2 text-center">選手2</th>
        <th className="px-3 py-2">備考</th>
      </tr>
    </thead>
  );
}

/** 対戦データを日付+試合番号でグループ化する */
function groupMatches(matches: MatchWithPlayers[]): MatchGroup[] {
  const map = new Map<string, MatchGroup>();

  for (const m of matches) {
    const key = `${m.date}_${m.match_no}`;
    const existing = map.get(key);
    if (existing) {
      existing.matches.push(m);
      const playerIds = new Set<string>();
      for (const em of existing.matches) {
        playerIds.add(em.player1_id);
        playerIds.add(em.player2_id);
      }
      existing.participantCount = playerIds.size;
    } else {
      map.set(key, {
        key,
        date: m.date,
        matchNo: m.match_no,
        participantCount: 2,
        matches: [m],
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.matchNo - a.matchNo;
  });
}

/** 試合グループを日ごとにまとめる */
function groupByDate(matchGroups: MatchGroup[]): DateGroup[] {
  const map = new Map<string, DateGroup>();

  for (const g of matchGroups) {
    const existing = map.get(g.date);
    if (existing) {
      existing.matchGroups.push(g);
      existing.matchCount = existing.matchGroups.length;
      const playerIds = new Set<string>();
      for (const mg of existing.matchGroups) {
        for (const m of mg.matches) {
          playerIds.add(m.player1_id);
          playerIds.add(m.player2_id);
        }
      }
      existing.participantCount = playerIds.size;
    } else {
      const playerIds = new Set<string>();
      for (const m of g.matches) {
        playerIds.add(m.player1_id);
        playerIds.add(m.player2_id);
      }
      map.set(g.date, {
        date: g.date,
        matchCount: 1,
        participantCount: playerIds.size,
        matchGroups: [g],
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
}

/** 試合グループの行（試合単位・日ごと共通） */
function MatchGroupRow({
  group,
  isExpanded,
  onToggle,
  onToggleLock,
  indent,
  restInfo,
}: {
  group: MatchGroup;
  isExpanded: boolean;
  onToggle: () => void;
  onToggleLock?: (date: string, matchNo: number, isLocked: boolean) => Promise<void>;
  indent?: boolean;
  restInfo?: { name: string; deleted: boolean };
}) {
  const hasUnrecorded = group.matches.some((m) => m.winner_id === null || m.card_diff === null);
  const isLocked = group.matches.some((m) => m.is_locked);

  return (
    <div className={`${indent ? 'ml-4' : ''}`}>
      <div className={`rounded-lg border ${hasUnrecorded ? 'border-amber-300' : 'border-gray-200'}`}>
        <div
          role="button"
          tabIndex={0}
          className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left text-sm hover:bg-gray-50"
          onClick={onToggle}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
        >
          <div className="flex items-center gap-4">
            {!indent && <span className="font-medium">{group.date}</span>}
            <span className="text-gray-600">第{group.matchNo}試合</span>
            <span className="inline-block w-[5.5rem] rounded-full bg-gray-100 px-2 py-0.5 text-center text-xs text-gray-600">
              {group.participantCount}人参加
            </span>
            {hasUnrecorded && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                未記録あり
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <RoleGuard roles={['admin', 'master', 'editor']}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleLock?.(group.date, group.matchNo, !isLocked);
                }}
                className={`shrink-0 rounded p-1 transition-colors ${isLocked ? 'text-blue-600 hover:text-blue-800' : 'text-gray-300 hover:text-gray-500'}`}
                aria-label={isLocked ? '保護を解除' : '保護する'}
              >
                {isLocked ? <LockIcon /> : <UnlockIcon />}
              </button>
              <a
                href={`/history/${group.date}/${group.matchNo}/edit`}
                onClick={(e) => { e.stopPropagation(); if (isLocked) e.preventDefault(); }}
                className={`rounded px-2 py-1 text-xs ${isLocked ? 'pointer-events-none text-gray-300' : 'text-blue-600 hover:bg-blue-50'}`}
              >
                編集
              </a>
            </RoleGuard>
            <span className="text-gray-400">{isExpanded ? '▲' : '▼'}</span>
          </div>
        </div>

        {isExpanded && (
          <div className="border-t px-2 pb-2">
            <table className="w-full table-fixed border-collapse text-sm">
              <PairTableHead />
              <tbody>
                {group.matches.map((match) => (
                  <MatchRow key={match.id} match={match} />
                ))}
              </tbody>
            </table>
            {restInfo && (
              <div className="mt-1 px-3 pb-1 text-xs text-gray-500">
                休み: <span className={restInfo.deleted ? 'text-gray-400' : ''}>{restInfo.name}{restInfo.deleted && '（削除済み）'}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** 対戦履歴テーブル */
export function MatchHistoryTable({
  matches,
  restPlayerMap,
  isFiltered,
  onToggleLock,
}: MatchHistoryTableProps) {
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [groupMode, setGroupMode] = useState<GroupMode>('match');

  const groups = useMemo(() => groupMatches(matches), [matches]);
  const dateGroups = useMemo(() => groupByDate(groups), [groups]);

  const toggleKey = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) { next.delete(key); } else { next.add(key); }
      return next;
    });
  };

  if (matches.length === 0) {
    return <p className="py-8 text-center text-gray-500">対戦履歴がありません</p>;
  }

  // 選手名フィルター時: フラット表示
  if (isFiltered) {
    return (
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b bg-gray-50 text-left text-gray-600">
              <th className="px-3 py-2">日付</th>
              <th className="px-3 py-2">試合</th>
              <th className="px-3 py-2">選手1</th>
              <th className="px-3 py-2 text-center">枚差</th>
              <th className="px-3 py-2">選手2</th>
              <th className="px-3 py-2">備考</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((match) => (
              <tr key={match.id} className="border-b hover:bg-gray-50">
                <td className="whitespace-nowrap px-3 py-2">{match.date}</td>
                <td className="px-3 py-2">{match.match_no}</td>
                <td className="px-3 py-2">
                  <PlayerName
                    name={match.player1?.name ?? '不明'}
                    deletedAt={match.player1?.deleted_at}
                    isWinner={match.winner_id === match.player1_id}
                  />
                </td>
                <td className="px-3 py-2 text-center">
                  {match.card_diff !== null ? match.card_diff : '-'}
                </td>
                <td className="px-3 py-2">
                  <PlayerName
                    name={match.player2?.name ?? '不明'}
                    deletedAt={match.player2?.deleted_at}
                    isWinner={match.winner_id === match.player2_id}
                  />
                </td>
                <td className="max-w-[120px] truncate px-3 py-2 text-gray-500">
                  {match.note || '-'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // 通常時: グループ表示
  return (
    <div className="space-y-3">
      {/* 表示切替 */}
      <div className="flex gap-1">
        <button
          type="button"
          onClick={() => setGroupMode('match')}
          className={`rounded px-3 py-1 text-xs font-medium transition-colors ${groupMode === 'match' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
        >
          試合ごと
        </button>
        <button
          type="button"
          onClick={() => setGroupMode('date')}
          className={`rounded px-3 py-1 text-xs font-medium transition-colors ${groupMode === 'date' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
        >
          日ごと
        </button>
      </div>

      {groupMode === 'match' ? (
        <div className="space-y-2">
          {groups.map((group) => (
            <MatchGroupRow
              key={group.key}
              group={group}
              isExpanded={expandedKeys.has(group.key)}
              onToggle={() => toggleKey(group.key)}
              onToggleLock={onToggleLock}
              restInfo={restPlayerMap?.get(`${group.date}:${group.matchNo}`)}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {dateGroups.map((dg) => {
            const dateKey = `date_${dg.date}`;
            const isDateExpanded = expandedKeys.has(dateKey);
            const hasUnrecorded = dg.matchGroups.some((mg) =>
              mg.matches.some((m) => m.winner_id === null || m.card_diff === null),
            );
            return (
              <div key={dg.date} className={`rounded-lg border ${hasUnrecorded ? 'border-amber-300' : 'border-gray-200'}`}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-sm hover:bg-gray-50"
                  onClick={() => toggleKey(dateKey)}
                >
                  <div className="flex items-center gap-4">
                    <span className="font-medium">{dg.date}</span>
                    <span className="inline-block w-[4rem] rounded-full bg-blue-100 px-2 py-0.5 text-center text-xs text-blue-700">
                      {dg.matchCount}試合
                    </span>
                    <span className="inline-block w-[5.5rem] rounded-full bg-gray-100 px-2 py-0.5 text-center text-xs text-gray-600">
                      {dg.participantCount}人参加
                    </span>
                    {hasUnrecorded && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                        未記録あり
                      </span>
                    )}
                  </div>
                  <span className="text-gray-400">{isDateExpanded ? '▲' : '▼'}</span>
                </button>

                {isDateExpanded && (
                  <div className="space-y-2 border-t px-2 py-2">
                    {dg.matchGroups
                      .sort((a, b) => a.matchNo - b.matchNo)
                      .map((group) => (
                        <MatchGroupRow
                          key={group.key}
                          group={group}
                          isExpanded={expandedKeys.has(group.key)}
                          onToggle={() => toggleKey(group.key)}
                          onToggleLock={onToggleLock}
                          indent
                          restInfo={restPlayerMap?.get(`${group.date}:${group.matchNo}`)}
                        />
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

'use client';

import { useState, useMemo } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { MatchWithPlayers } from '../utils/types';
import { MatchResultForm } from './MatchResultForm';

type MatchHistoryTableProps = {
  matches: MatchWithPlayers[];
  isFiltered: boolean;
  onUpdateResult: (id: string, winnerId: string | null, cardDiff: number | null) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
};

/** 試合グループ（日付 + 試合番号でまとめた単位） */
type MatchGroup = {
  key: string;
  date: string;
  matchNo: number;
  participantCount: number;
  matches: MatchWithPlayers[];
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

/** 個別ペア行 */
function MatchRow({
  match,
  editingId,
  onEdit,
  onCancelEdit,
  onUpdateResult,
  onDelete,
}: {
  match: MatchWithPlayers;
  editingId: string | null;
  onEdit: (id: string) => void;
  onCancelEdit: () => void;
  onUpdateResult: (id: string, winnerId: string | null, cardDiff: number | null) => Promise<void>;
  onDelete: (id: string) => void;
}) {
  if (editingId === match.id) {
    return (
      <tr className="border-b">
        <td colSpan={5} className="p-2">
          <MatchResultForm
            match={match}
            onSave={async (id, winnerId, cardDiff) => {
              await onUpdateResult(id, winnerId, cardDiff);
              onCancelEdit();
            }}
            onCancel={onCancelEdit}
          />
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-b hover:bg-gray-50">
      <td className="px-3 py-2">
        <PlayerName name={match.player1?.name ?? '不明'} deletedAt={match.player1?.deleted_at} isWinner={match.winner_id === match.player1_id} />
      </td>
      <td className="px-3 py-2">
        <PlayerName name={match.player2?.name ?? '不明'} deletedAt={match.player2?.deleted_at} isWinner={match.winner_id === match.player2_id} />
      </td>
      <td className="px-3 py-2">{match.card_diff !== null ? match.card_diff : '-'}</td>
      <td className="max-w-[120px] truncate px-3 py-2 text-gray-500">{match.note || '-'}</td>
      <td className="whitespace-nowrap px-3 py-2">
        <div className="flex gap-1">
          <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => onEdit(match.id)}>
            編集
          </Button>
          <Button
            variant="ghost"
            className="px-2 py-1 text-xs text-red-600 hover:bg-red-50"
            onClick={() => onDelete(match.id)}
          >
            削除
          </Button>
        </div>
      </td>
    </tr>
  );
}

/** ペア詳細テーブルのヘッダー */
function PairTableHead() {
  return (
    <thead>
      <tr className="border-b bg-gray-50 text-left text-gray-600">
        <th className="px-3 py-2">選手1</th>
        <th className="px-3 py-2">選手2</th>
        <th className="px-3 py-2">枚差</th>
        <th className="px-3 py-2">備考</th>
        <th className="px-3 py-2">操作</th>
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
      // 参加人数を再計算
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

  // 日付降順、試合番号降順
  return Array.from(map.values()).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.matchNo - a.matchNo;
  });
}

/** 対戦履歴テーブル */
export function MatchHistoryTable({
  matches,
  isFiltered,
  onUpdateResult,
  onDelete,
}: MatchHistoryTableProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [expandedGroupKey, setExpandedGroupKey] = useState<string | null>(null);

  const groups = useMemo(() => groupMatches(matches), [matches]);

  const handleConfirmDelete = async () => {
    if (deleteTarget) {
      await onDelete(deleteTarget);
      setDeleteTarget(null);
    }
  };

  const toggleGroup = (key: string) => {
    setExpandedGroupKey((prev) => (prev === key ? null : key));
  };

  if (matches.length === 0) {
    return <p className="py-8 text-center text-gray-500">対戦履歴がありません</p>;
  }

  // 選手名フィルター時: フラット表示
  if (isFiltered) {
    return (
      <>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b bg-gray-50 text-left text-gray-600">
                <th className="px-3 py-2">日付</th>
                <th className="px-3 py-2">試合</th>
                <th className="px-3 py-2">選手1</th>
                <th className="px-3 py-2">選手2</th>
                <th className="px-3 py-2">枚差</th>
                <th className="px-3 py-2">備考</th>
                <th className="px-3 py-2">操作</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((match) => (
                <tr key={match.id} className="border-b hover:bg-gray-50">
                  {editingId === match.id ? (
                    <td colSpan={7} className="p-2">
                      <MatchResultForm
                        match={match}
                        onSave={async (id, winnerId, cardDiff) => {
                          await onUpdateResult(id, winnerId, cardDiff);
                          setEditingId(null);
                        }}
                        onCancel={() => setEditingId(null)}
                      />
                    </td>
                  ) : (
                    <>
                      <td className="whitespace-nowrap px-3 py-2">{match.date}</td>
                      <td className="px-3 py-2">{match.match_no}</td>
                      <td className="px-3 py-2">
                        <PlayerName
                          name={match.player1?.name ?? '不明'}
                          deletedAt={match.player1?.deleted_at}
                          isWinner={match.winner_id === match.player1_id}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <PlayerName
                          name={match.player2?.name ?? '不明'}
                          deletedAt={match.player2?.deleted_at}
                          isWinner={match.winner_id === match.player2_id}
                        />
                      </td>
                      <td className="px-3 py-2">
                        {match.card_diff !== null ? match.card_diff : '-'}
                      </td>
                      <td className="max-w-[120px] truncate px-3 py-2 text-gray-500">
                        {match.note || '-'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <div className="flex gap-1">
                          <Button
                            variant="ghost"
                            className="px-2 py-1 text-xs"
                            onClick={() => setEditingId(match.id)}
                          >
                            編集
                          </Button>
                          <Button
                            variant="ghost"
                            className="px-2 py-1 text-xs text-red-600 hover:bg-red-50"
                            onClick={() => setDeleteTarget(match.id)}
                          >
                            削除
                          </Button>
                        </div>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <ConfirmDialog
          open={deleteTarget !== null}
          title="対戦データの削除"
          message="この対戦データを削除しますか？この操作は取り消せません。"
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      </>
    );
  }

  // 通常時: グループ表示
  return (
    <>
      <div className="space-y-2">
        {groups.map((group) => {
          const isExpanded = expandedGroupKey === group.key;
          return (
            <div key={group.key} className="rounded-lg border border-gray-200">
              <button
                type="button"
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm hover:bg-gray-50"
                onClick={() => toggleGroup(group.key)}
              >
                <div className="flex items-center gap-4">
                  <span className="font-medium">{group.date}</span>
                  <span className="text-gray-600">第{group.matchNo}試合</span>
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                    {group.participantCount}人参加
                  </span>
                </div>
                <span className="text-gray-400">{isExpanded ? '▲' : '▼'}</span>
              </button>

              {isExpanded && (
                <div className="border-t px-2 pb-2">
                  <table className="w-full border-collapse text-sm">
                    <PairTableHead />
                    <tbody>
                      {group.matches.map((match) => (
                        <MatchRow
                          key={match.id}
                          match={match}
                          editingId={editingId}
                          onEdit={setEditingId}
                          onCancelEdit={() => setEditingId(null)}
                          onUpdateResult={onUpdateResult}
                          onDelete={setDeleteTarget}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="対戦データの削除"
        message="この対戦データを削除しますか？この操作は取り消せません。"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  );
}

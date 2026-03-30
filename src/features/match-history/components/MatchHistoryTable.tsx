'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { MatchWithPlayers } from '../utils/types';
import { MatchResultForm } from './MatchResultForm';

type MatchHistoryTableProps = {
  matches: MatchWithPlayers[];
  onUpdateResult: (id: string, winnerId: string | null, cardDiff: number | null) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
};

/** 選手名を表示する（削除済みの場合はグレーアウト） */
function PlayerName({ name, deletedAt }: { name: string; deletedAt: string | null | undefined }) {
  if (deletedAt) {
    return <span className="text-gray-400">{name}(削除済み)</span>;
  }
  return <span>{name}</span>;
}

/** 対戦履歴テーブル */
export function MatchHistoryTable({ matches, onUpdateResult, onDelete }: MatchHistoryTableProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const handleConfirmDelete = async () => {
    if (deleteTarget) {
      await onDelete(deleteTarget);
      setDeleteTarget(null);
    }
  };

  if (matches.length === 0) {
    return <p className="py-8 text-center text-gray-500">対戦履歴がありません</p>;
  }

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
              <th className="px-3 py-2">勝者</th>
              <th className="px-3 py-2">枚差</th>
              <th className="px-3 py-2">備考</th>
              <th className="px-3 py-2">操作</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((match) => (
              <tr key={match.id} className="border-b hover:bg-gray-50">
                {editingId === match.id ? (
                  <td colSpan={8} className="p-2">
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
                      />
                    </td>
                    <td className="px-3 py-2">
                      <PlayerName
                        name={match.player2?.name ?? '不明'}
                        deletedAt={match.player2?.deleted_at}
                      />
                    </td>
                    <td className="px-3 py-2">
                      {match.winner_id ? (
                        <span className="font-medium text-green-700">
                          {match.winner_id === match.player1_id
                            ? match.player1?.name
                            : match.player2?.name}
                        </span>
                      ) : (
                        <span className="text-gray-400">未記録</span>
                      )}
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

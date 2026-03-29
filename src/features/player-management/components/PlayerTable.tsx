'use client';

import { RANK_LABELS } from '@/constants/rank';
import type { Rank } from '@/constants/rank';

import type { PlayerWithGrade } from '../hooks/use-players';

type PlayerTableProps = {
  players: PlayerWithGrade[];
  onEdit: (id: string) => void;
  onDelete: (player: PlayerWithGrade) => void;
};

/** 選手一覧テーブル（名前・区分・級・種別を表示し、編集・削除操作を提供する） */
export function PlayerTable({ players, onEdit, onDelete }: PlayerTableProps) {
  if (players.length === 0) {
    return <p className="py-8 text-center text-gray-500">選手が登録されていません</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b bg-gray-50 text-left">
            <th className="px-4 py-3 font-medium text-gray-700">名前</th>
            <th className="px-4 py-3 font-medium text-gray-700">区分</th>
            <th className="px-4 py-3 font-medium text-gray-700">級</th>
            <th className="px-4 py-3 font-medium text-gray-700">種別</th>
            <th className="px-4 py-3 font-medium text-gray-700">操作</th>
          </tr>
        </thead>
        <tbody>
          {players.map((player) => (
            <tr key={player.id} className="border-b hover:bg-gray-50">
              <td className="px-4 py-3">{player.name}</td>
              <td className="px-4 py-3 text-gray-600">{player.grade_options?.label ?? '未設定'}</td>
              <td className="px-4 py-3">
                <span className="inline-block rounded bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800">
                  {RANK_LABELS[player.rank as Rank] ?? player.rank}
                </span>
              </td>
              <td className="px-4 py-3 text-gray-600">
                {player.is_guest ? (
                  <span className="text-orange-600">
                    ゲスト{player.guest_org_name ? `（${player.guest_org_name}）` : ''}
                  </span>
                ) : (
                  '正規'
                )}
              </td>
              <td className="px-4 py-3">
                <div className="flex gap-2">
                  <button
                    onClick={() => onEdit(player.id)}
                    className="text-blue-600 hover:underline"
                  >
                    編集
                  </button>
                  <button onClick={() => onDelete(player)} className="text-red-600 hover:underline">
                    削除
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

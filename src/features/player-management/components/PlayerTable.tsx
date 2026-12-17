'use client';

import { LastChangeLink } from '@/components/ui/LastChangeLink';
import { RankBadge } from '@/components/ui/RankBadge';
import { RoleGuard } from '@/components/ui/RoleGuard';
import { PLAYER_MESSAGES } from '@/constants/messages';
import type { ActiveFilter } from '@/constants/player';

import type { PlayerWithGrade } from '../hooks/use-players';

type PlayerTableProps = {
  players: PlayerWithGrade[];
  activeFilter?: ActiveFilter;
  /** 検索・絞り込み中か（0 件のときの文言を「登録されていない」と「一致しない」で分ける） */
  isFiltered?: boolean;
  onEdit: (id: string) => void;
  onDelete: (player: PlayerWithGrade) => void;
};

/** 選手一覧テーブル（名前・区分・級・種別を表示し、編集・削除操作を提供する） */
export function PlayerTable({ players, activeFilter, isFiltered = false, onEdit, onDelete }: PlayerTableProps) {
  if (players.length === 0) {
    return (
      <p className="py-8 text-center text-gray-500">{isFiltered ? PLAYER_MESSAGES.noMatch : PLAYER_MESSAGES.empty}</p>
    );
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
            <RoleGuard roles={['admin', 'master', 'editor']}>
              <th className="px-4 py-3 font-medium text-gray-700">操作</th>
            </RoleGuard>
          </tr>
        </thead>
        <tbody>
          {players.map((player) => (
            <tr key={player.id} className={`border-b hover:bg-gray-50 ${activeFilter === 'all' && !player.is_active ? 'opacity-50' : ''}`}>
              <td className="px-4 py-3">
                <div>{player.name}</div>
                {/* だれがいつ変えたかを辿れるよう，その選手だけの変更履歴への入口を小さく添える */}
                <LastChangeLink table="players" recordId={player.id} />
              </td>
              <td className="px-4 py-3 text-gray-600">{player.grade_options?.label ?? '未設定'}</td>
              <td className="px-4 py-3">
                <RankBadge rank={player.rank} />
              </td>
              <td className="px-4 py-3 text-gray-600">
                {player.is_guest ? (
                  <span className="text-orange-600">
                    {player.guest_org_name || 'ゲスト'}
                  </span>
                ) : (
                  '正規'
                )}
              </td>
              <RoleGuard roles={['admin', 'master', 'editor']}>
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
              </RoleGuard>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

'use client';

import { playersApiPath } from '@/constants/api';
import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { useAsyncResource } from '@/hooks/use-async-resource';
import { apiFetch } from '@/lib/api/client';
import type { Player } from '@/types/tables';

const NO_NAMES: string[] = [];

/**
 * 回答用ページ（/a/<トークン>）と同じ範囲の選手名を読む
 * （削除済みを除く全員．ゲスト・非アクティブの選手を含む．同じ名前は 1 つにまとめる）
 */
async function fetchPlayerNames(): Promise<string[]> {
  const res = await apiFetch(playersApiPath());
  if (!res.ok) throw new Error('fetch failed');
  const players: Pick<Player, 'name'>[] = await res.json();
  return [...new Set(players.map((p) => p.name))];
}

/**
 * 回答を直すフォームの名前の候補に出す選手名．
 * 読み込み中・失敗時は空（フォームは一覧が空なら「選手の一覧にない名前です」を出さない）
 */
export function useAttendancePlayerNames() {
  const { data, error } = useAsyncResource<string[]>(fetchPlayerNames, NO_NAMES, ATTENDANCE_MESSAGES.playerNamesFailed);
  return { playerNames: data, error };
}

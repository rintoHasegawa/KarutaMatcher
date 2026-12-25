'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

import { invalidateLastChanges } from '@/hooks/use-last-change';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import type { RealtimeTable } from '@/constants/realtime';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import type { Player } from '@/types/tables';
import { createPlayerKeywordMatcher } from '@/utils/player-search';

import { EMPTY_HISTORY_FILTER } from '../utils/history-filter-query';
import type { MatchWithPlayers, HistoryFilter, TeamMatch, TeamMatchMap } from '../utils/types';

/** 休み情報: date+matchNo → 休みの選手（参加人数に数えるため ID も持つ） */
export type RestPlayerMap = Map<string, { playerId: string; name: string; deleted: boolean }>;

type UseMatchHistoryPageReturn = {
  matches: MatchWithPlayers[];
  restPlayerMap: RestPlayerMap;
  teamMatchMap: TeamMatchMap;
  loading: boolean;
  error: string | null;
  /** 団体戦の取得に失敗したときの注意（対戦の一覧は団体戦なしとして表示する） */
  teamMatchError: string | null;
  filter: HistoryFilter;
  setFilter: (filter: HistoryFilter) => void;
  /** 今の条件の対戦がそろって表示されているか（読み込み中・0 件・取得エラーでは false．CSV 出力に使う） */
  canExport: boolean;
  /** 試合の保護を切り替える．失敗は例外にせず error で知らせる */
  toggleLock: (date: string, matchNo: number, isLocked: boolean) => Promise<void>;
  /** 読み込み中の表示を出さずに今の条件で取り直す（他の人の変更を反映するとき） */
  refresh: () => void;
};

/**
 * 団体戦の一覧を取得する．取得に失敗したとき（通信エラーを含む）は console.error に記録して
 * null を返す（対戦履歴の表示は止めない）．一覧以外の応答（想定外の形）は団体戦なしとして扱う
 */
async function readTeamMatches(request: Promise<Response>): Promise<TeamMatch[] | null> {
  try {
    const res = await request;
    if (!res.ok) throw new Error(`status ${res.status}`);
    const data: unknown = await res.json();
    return Array.isArray(data) ? (data as TeamMatch[]) : [];
  } catch (err) {
    console.error('Failed to fetch team matches:', err);
    return null;
  }
}

const REST_FETCH_FAILED_MESSAGE = '休みの取得に失敗しました';

const LOCK_FAILED_MESSAGE = 'ロック切替に失敗しました';

const HISTORY_TABLES: readonly RealtimeTable[] = ['matches', 'match_rests', 'team_matches', 'players'];

/**
 * 対戦履歴の一覧を取得し，絞り込み・保護の切り替え・他の人の変更の反映を扱う
 * @param initialFilter - 最初に表示するときの条件（URL に残した条件で開くときに渡す）
 */
export function useMatchHistoryPage(
  initialFilter: HistoryFilter = EMPTY_HISTORY_FILTER,
): UseMatchHistoryPageReturn {
  const [matches, setMatches] = useState<MatchWithPlayers[]>([]);
  const [restPlayerMap, setRestPlayerMap] = useState<RestPlayerMap>(new Map());
  const [teamMatchMap, setTeamMatchMap] = useState<TeamMatchMap>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 取得の失敗と分けて持つ（保護の切り替えに成功しても，取得の失敗の表示は消さないため）
  const [lockError, setLockError] = useState<string | null>(null);
  const [teamMatchError, setTeamMatchError] = useState<string | null>(null);
  const [filter, setFilter] = useState<HistoryFilter>(initialFilter);
  // 他の人の保存による取り直しでは「読み込み中...」に切り替えず，今の一覧を出したまま差し替える
  const [refreshKey, setRefreshKey] = useState(0);
  const silentRef = useRef(false);
  /** 今の一覧を取得したときの条件（まだ 1 度も表示していなければ null） */
  const shownFilterRef = useRef<HistoryFilter | null>(null);
  // 取得に失敗して前の条件の一覧が残っている間に出力させないため，描画でも条件を見比べる
  const [shownFilter, setShownFilter] = useState<HistoryFilter | null>(null);

  useEffect(() => {
    let cancelled = false;
    const silent = silentRef.current;
    silentRef.current = false;

    const fetchData = async () => {
      if (!silent) setLoading(true);
      setError(null);
      setLockError(null);

      try {
        // 削除済みの選手の名前も解決できるよう削除済みを含めて取得する（Issue #173）
        const playersRes = await apiFetch(playersApiPath('all', { includeDeleted: true }));
        if (!playersRes.ok) throw new Error('選手データの取得に失敗しました');
        const playersData: Player[] = await playersRes.json();
        if (cancelled) return;

        const params = new URLSearchParams();
        if (filter.dateFrom) params.set('date_from', filter.dateFrom);
        if (filter.dateTo) params.set('date_to', filter.dateTo);

        // 団体戦の取得は通信エラーも含めて readTeamMatches の中で受け止める（Promise.all に入れると
        // reject で対戦履歴全体がエラーになるため）．並行して取得するため先に開始しておく
        const teamsRequest = readTeamMatches(apiFetch(`/api/team-matches?${params.toString()}`));
        const [matchesRes, restRes] = await Promise.all([
          apiFetch(`/api/matches?${params.toString()}`),
          apiFetch(`/api/match-rests?${filter.dateFrom ? `date_from=${filter.dateFrom}` : ''}`),
        ]);
        if (!matchesRes.ok) throw new Error('対戦データの取得に失敗しました');
        const matchesData = await matchesRes.json();
        // 途中で条件が変わったときに古い応答を反映しないよう，state へ反映する前に全ての await を済ませる
        const restData: { player_id: string; date: string; match_no: number }[] = restRes.ok
          ? await restRes.json()
          : [];
        const teams = await teamsRequest;
        if (cancelled) return;
        if (!restRes.ok) {
          // 休みが読めないまま反映すると，表示中の休みが消えて見える．静かな取り直しでは今の表示を残す
          if (silent && shownFilterRef.current === filter) throw new Error(REST_FETCH_FAILED_MESSAGE);
          // 今の条件の表示がまだ無いときは，対戦の一覧だけでも表示する
          setError(REST_FETCH_FAILED_MESSAGE);
        }
        shownFilterRef.current = filter;
        setShownFilter(filter);
        // 団体戦の取得に失敗しても対戦の一覧は表示する（全ペアを個人戦として表示し，注意を出す）．
        // 取り直しに失敗して前の一覧を残すときに注意だけ消えないよう，一覧を差し替えるここでだけ変える
        setTeamMatchError(teams ? null : TEAM_MATCH_MESSAGES.fetchFailed);
        setTeamMatchMap(new Map((teams ?? []).map((t) => [t.id, t])));

        const playerMap = new Map(playersData.map((p) => [p.id, p]));

        // 休み情報を構築
        const rMap: RestPlayerMap = new Map();
        for (const r of restData) {
          const player = playerMap.get(r.player_id);
          const key = `${r.date}:${r.match_no}`;
          rMap.set(key, {
            playerId: r.player_id,
            name: player?.name ?? '不明',
            deleted: player?.deleted_at != null,
          });
        }
        setRestPlayerMap(rMap);

        let filtered = matchesData.map((m: MatchWithPlayers) => {
          const p1 = playerMap.get(m.player1_id);
          const p2 = playerMap.get(m.player2_id);
          return {
            ...m,
            player1: p1 ? { ...p1, rank: m.player1_rank } : null,
            player2: p2 ? { ...p2, rank: m.player2_rank } : null,
          };
        });

        if (filter.playerName) {
          const matchesKeyword = createPlayerKeywordMatcher(filter.playerName);
          filtered = filtered.filter(
            (m: MatchWithPlayers) =>
              (m.player1 != null && matchesKeyword(m.player1)) || (m.player2 != null && matchesKeyword(m.player2)),
          );
        }

        setMatches(filtered);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'エラーが発生しました');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [filter, refreshKey]);

  const refresh = useCallback(() => {
    silentRef.current = true;
    setRefreshKey((k) => k + 1);
  }, []);

  // 対戦の行には選手の名前・休み・団体戦のまとまりも出すため，それらの変更でも取り直す
  useRealtimeRefresh(HISTORY_TABLES, () => {
    invalidateLastChanges('matches');
    refresh();
  });

  const toggleLock = useCallback(
    async (date: string, matchNo: number, isLocked: boolean) => {
      setLockError(null);
      try {
        const res = await apiFetch('/api/matches/lock', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date, matchNo, isLocked }),
        });
        if (!res.ok) {
          setLockError(await readApiErrorMessage(res, LOCK_FAILED_MESSAGE));
          return;
        }
      } catch (err) {
        console.error('Failed to toggle match lock:', err);
        setLockError(LOCK_FAILED_MESSAGE);
        return;
      }

      setMatches((prev) =>
        prev.map((m) =>
          m.date === date && m.match_no === matchNo
            ? { ...m, is_locked: isLocked }
            : m,
        ),
      );
    },
    [],
  );

  return {
    matches,
    restPlayerMap,
    teamMatchMap,
    loading,
    // 取得の失敗が出ている間も，保護の切り替えの失敗が分かるよう両方を出す
    error: [error, lockError].filter((message) => message !== null).join('。') || null,
    // 読み込み中は一覧を出さないので，一覧についての注意も出さない
    teamMatchError: loading ? null : teamMatchError,
    filter,
    setFilter,
    // 団体戦が取得できていないと団体戦の列が誤って空欄になるため，その間も出力させない．
    // 保護の切り替えの失敗（lockError）は一覧の内容に関わらないので含めない
    canExport:
      !loading && error === null && teamMatchError === null && shownFilter === filter && matches.length > 0,
    toggleLock,
    refresh,
  };
}

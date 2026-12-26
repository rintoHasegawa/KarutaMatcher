import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { MCP_MAX_HEAD_TO_HEAD } from '@/constants/mcp';
import { fetchMembershipRole, type UserRole } from '@/lib/auth/session';
import { fetchNextMatchNo } from '@/lib/supabase/match';
import { fetchUserOrganizations } from '@/lib/supabase/organization';
import { fetchOrgPlayerList } from '@/lib/supabase/player';
import { applyDateRange, orderMatchesNewestFirst } from '@/lib/supabase/query';
import { fetchOrgStatistics } from '@/lib/supabase/statistics';
import type { Database } from '@/types/database';
import type { PlayerStatistics } from '@/types/statistics';
import { isUuid } from '@/utils/uuid';

type Client = SupabaseClient<Database>;

/** 取得の開始位置が全件数を超えたときの PostgREST のエラーコード（HTTP 416） */
const RANGE_NOT_SATISFIABLE = 'PGRST103';

/** DB の取得に失敗したことを表すエラー（ツールの結果には定型文だけを返し，詳細はサーバーログに出す） */
export class McpDataError extends Error {
  constructor(
    readonly context: string,
    readonly cause: PostgrestError,
  ) {
    super(`MCP data fetch failed: ${context}`);
  }
}

/** ページ送りの指定 */
export type PageOptions = { limit: number; offset: number };

/** ページ送りの付いた一覧 */
export type Page<T> = {
  /** 条件に合う全件数 */
  total: number;
  offset: number;
  limit: number;
  /** 続きがあるときに次の呼び出しで offset に渡す値（無ければ null） */
  next_offset: number | null;
  items: T[];
};

function toPage<T>(items: T[], total: number, { limit, offset }: PageOptions): Page<T> {
  const next = offset + items.length;
  return { total, offset, limit, next_offset: next < total ? next : null, items };
}

function paginate<T>(all: T[], page: PageOptions): Page<T> {
  return toPage(all.slice(page.offset, page.offset + page.limit), all.length, page);
}

/**
 * かるた会への所属を確かめ，自分のロールを返す（所属していない・ID の形が不正なら null）。
 * RLS は所属するどの会の行も通すため，ツールごとに既存の API と同じく memberships で確かめる
 * （TECH_01「かるた会の境界」）。所属していない会は存在を明かさず「見つからない」として扱う
 */
export async function resolveOrgRole(
  supabase: Client,
  userId: string,
  orgId: string,
): Promise<UserRole | null> {
  if (!isUuid(orgId)) return null;
  return fetchMembershipRole(supabase, userId, orgId);
}

/** 所属するかるた会と自分の権限の一覧（list_organizations） */
export async function listOrganizations(supabase: Client, userId: string) {
  const { organizations, error } = await fetchUserOrganizations(supabase, userId);
  if (error) throw new McpDataError('list_organizations', error);
  return { organizations: organizations ?? [] };
}

/** 選手の状態の指定（選手一覧 API の active と同じ値） */
export type PlayerStatus = 'active' | 'inactive' | 'all';

/** 選手の一覧（list_players）。絞り込み・並び順は選手一覧 API（GET /api/players）と同じ */
export async function listPlayers(
  supabase: Client,
  orgId: string,
  options: { status: PlayerStatus; search?: string } & PageOptions,
) {
  const { players, error } = await fetchOrgPlayerList(supabase, orgId, {
    search: options.search,
    activeFilter: options.status,
  });
  if (error) throw new McpDataError('list_players', error);

  const items = (players ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    name_kana: p.name_kana,
    rank: p.rank,
    grade: (p.grade_options as { label?: string } | null)?.label ?? null,
    is_guest: p.is_guest,
    guest_org_name: p.guest_org_name,
    is_active: p.is_active,
  }));
  return paginate(items, options);
}

/**
 * 選手 ID がそのかるた会の選手か（削除済みを含む）。
 * 別の会の選手 ID で絞り込んでも何も返らないだけだが，「見つからない」と伝えて AI が ID を確かめ直せるようにする
 */
export async function isOrgPlayer(supabase: Client, orgId: string, playerId: string): Promise<boolean> {
  if (!isUuid(playerId)) return false;
  const { data, error } = await supabase
    .from('players')
    .select('id')
    .eq('org_id', orgId)
    .eq('id', playerId)
    .maybeSingle();
  if (error) throw new McpDataError('isOrgPlayer', error);
  return !!data;
}

/** 期間の指定（YYYY-MM-DD．どちらも含む） */
export type DateRange = { dateFrom?: string; dateTo?: string };

/**
 * 対戦履歴（get_match_history）。日付・試合番号の降順（対戦履歴 API と同じ並び）で，
 * 選手名・勝者名と，同じ試合の休みの選手を付けて返す
 */
export async function getMatchHistory(
  supabase: Client,
  orgId: string,
  options: DateRange & { playerId?: string } & PageOptions,
) {
  const buildMatchQuery = (selectOptions: { count: 'exact'; head?: boolean }) => {
    const query = applyDateRange(
      orderMatchesNewestFirst(
        supabase
          .from('matches')
          .select(
            'id, date, match_no, player1_id, player2_id, winner_id, card_diff, note, team_match_id, is_locked',
            selectOptions,
          )
          .eq('org_id', orgId),
      ),
      options.dateFrom ?? null,
      options.dateTo ?? null,
    );
    // playerId は呼び出し側で UUID の形とこの会の選手であることを確かめ済み（PostgREST の式に入れても安全）
    return options.playerId
      ? query.or(`player1_id.eq.${options.playerId},player2_id.eq.${options.playerId}`)
      : query;
  };

  const { data: matches, error: matchError, count } = await buildMatchQuery({ count: 'exact' }).range(
    options.offset,
    options.offset + options.limit - 1,
  );
  if (matchError?.code === RANGE_NOT_SATISFIABLE) {
    // エラーの応答には全件数が付かないため，同じ条件で数え直して空のページを返す（ほかの一覧系のツールと同じ結果）
    const { count: total, error: countError } = await buildMatchQuery({ count: 'exact', head: true });
    if (countError) throw new McpDataError('get_match_history:count', countError);
    return toPage([], total ?? 0, options);
  }
  if (matchError) throw new McpDataError('get_match_history:matches', matchError);

  const rows = matches ?? [];

  // 名前の解決には削除済みの選手も含める（過去の対戦の相手が削除されていても名前を出す）
  const { data: players, error: playerError } = await supabase
    .from('players')
    .select('id, name, deleted_at')
    .eq('org_id', orgId);
  if (playerError) throw new McpDataError('get_match_history:players', playerError);
  const nameById = new Map((players ?? []).map((p) => [p.id, { name: p.name, deleted: p.deleted_at !== null }]));
  const playerRef = (id: string | null) =>
    id === null ? null : { id, name: nameById.get(id)?.name ?? null, deleted: nameById.get(id)?.deleted ?? false };

  // このページに出てくる試合の休みだけを付ける
  const restsByMatch = new Map<string, ReturnType<typeof playerRef>>();
  if (rows.length > 0) {
    const dates = rows.map((m) => m.date).sort();
    const { data: rests, error: restError } = await supabase
      .from('match_rests')
      .select('date, match_no, player_id')
      .eq('org_id', orgId)
      .gte('date', dates[0])
      .lte('date', dates[dates.length - 1]);
    if (restError) throw new McpDataError('get_match_history:rests', restError);
    for (const r of rests ?? []) restsByMatch.set(`${r.date}#${r.match_no}`, playerRef(r.player_id));
  }

  const items = rows.map((m) => ({
    id: m.id,
    date: m.date,
    match_no: m.match_no,
    player1: playerRef(m.player1_id),
    player2: playerRef(m.player2_id),
    // 結果が未記録の対戦は winner が null
    winner: playerRef(m.winner_id),
    card_diff: m.card_diff,
    note: m.note,
    is_team_match: m.team_match_id !== null,
    // 編集から保護されている対戦には結果を記録できない
    is_locked: m.is_locked,
    rest_player: restsByMatch.get(`${m.date}#${m.match_no}`) ?? null,
  }));

  return toPage(items, count ?? items.length, options);
}

function summarizeStatistics(s: PlayerStatistics) {
  return {
    player_id: s.playerId,
    name: s.playerName,
    name_kana: s.playerNameKana,
    deleted: s.isDeleted,
    rank: s.rank,
    grade: s.gradeLabel ?? null,
    matches_played: s.matchesPlayed,
    wins: s.wins,
    losses: s.losses,
    unrecorded: s.unrecorded,
    win_rate_percent: s.winRate,
  };
}

/**
 * 選手ごとの成績（get_statistics）。対戦の成績の計算は統計 API（GET /api/statistics）と同じ（休みは集計しない）。
 * 選手を指定したときだけ，直接対決（相手ごと）と級別勝率を付ける（全選手分を返すと量が多いため）
 */
export async function getStatistics(
  supabase: Client,
  orgId: string,
  options: DateRange & { playerId?: string; status: PlayerStatus } & PageOptions,
) {
  const { statistics, error } = await fetchOrgStatistics(supabase, orgId, {
    dateFrom: options.dateFrom ?? null,
    dateTo: options.dateTo ?? null,
    activeFilter: options.status,
  });
  if (error) throw new McpDataError('get_statistics', error);
  const all = statistics ?? [];

  if (options.playerId) {
    // DB の UUID は小文字で返るため，大文字で渡された ID も同じ選手として扱う
    const playerId = options.playerId.toLowerCase();
    const target = all.find((s) => s.playerId === playerId);
    if (!target) return { player: null };
    return {
      player: {
        ...summarizeStatistics(target),
        head_to_head: target.headToHead.slice(0, MCP_MAX_HEAD_TO_HEAD).map((h) => ({
          opponent_id: h.opponentId,
          opponent_name: h.opponentName,
          opponent_deleted: h.opponentDeleted,
          matches: h.matches,
          wins: h.wins,
          losses: h.losses,
        })),
        head_to_head_total: target.headToHead.length,
        // 対戦時点の相手の級ごとの勝率
        by_opponent_rank: target.gradeStats.map((g) => ({
          rank: g.rank,
          matches: g.matches,
          wins: g.wins,
          win_rate_percent: g.winRate,
        })),
      },
    };
  }

  return paginate(all.map(summarizeStatistics), options);
}

/** 指定日の次の試合番号（get_next_match_number）。試合番号 API と同じ */
export async function getNextMatchNumber(supabase: Client, orgId: string, date: string) {
  const { matchNo, error } = await fetchNextMatchNo(supabase, orgId, date);
  if (error) throw new McpDataError('get_next_match_number', error);
  return { date, next_match_no: matchNo };
}

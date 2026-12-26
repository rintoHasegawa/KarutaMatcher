import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { getLoginState } from '@/lib/auth/login-user';
import { compareMatchesNewestFirst, fetchAllRows } from '@/lib/supabase/query';
import type { Database } from '@/types/database';
import type { Match } from '@/types/tables';
import { mapById } from '@/utils/collection';
import { jstDateKey } from '@/utils/jst-time';
import { UNKNOWN_PLAYER_NAME } from '@personal/constants/records';
import type { LoadRecordsResult, MatchRecord, Opponent, RestRecord } from '@personal/types/records';
import { isOwnMatch, toMatchRecord } from '@personal/utils/convert';

type Client = SupabaseClient<Database>;

/** 自分の選手（所属するかるた会と，そこで結びついた選手） */
type OwnPlayer = { clubId: string; clubName: string; playerId: string };

/** 取得の応答から行を取り出す．欠けた数字を出さないよう，1 つでも失敗したら全体を失敗にする */
function unwrap<T>(
  result: { data: T; error: null } | { data: null; error: PostgrestError },
  label: string,
): T {
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  return result.data as T;
}

/** 1 つのかるた会の，自分の対戦・休みと，対戦した相手の名前を読む */
async function loadClub(supabase: Client, { clubId, playerId }: OwnPlayer) {
  const [matchResult, restResult, playerResult, teamResult] = await Promise.all([
    fetchAllRows(() =>
      supabase
        .from('matches')
        .select('*', { count: 'exact' })
        .eq('org_id', clubId)
        // playerId は memberships から求めた UUID（利用者の入力は入らない）
        .or(`player1_id.eq.${playerId},player2_id.eq.${playerId}`),
    ),
    fetchAllRows(() =>
      supabase
        .from('match_rests')
        .select('id, date, match_no', { count: 'exact' })
        .eq('org_id', clubId)
        .eq('player_id', playerId),
    ),
    // 削除済みの選手も，過去の相手の名前を出すために含める（かるた会アプリの統計と同じ）
    fetchAllRows(() =>
      supabase
        .from('players')
        .select('id, name, name_kana, deleted_at', { count: 'exact' })
        .eq('org_id', clubId),
    ),
    fetchAllRows(() =>
      supabase
        .from('team_matches')
        .select('id, team1_name, team2_name', { count: 'exact' })
        .eq('org_id', clubId),
    ),
  ]);

  // 他人同士の対戦を返さないための二重の確認（問い合わせの条件を変えたときの保険）
  const matches: Match[] = unwrap(matchResult, '対戦の取得').filter((m) => isOwnMatch(m, playerId));
  const players = mapById(unwrap(playerResult, '選手の取得'));
  const teams = mapById(unwrap(teamResult, '団体戦の取得'));
  // かるた会アプリの参加日数と同じく，休みの記録はすべて数える（対戦が消えて休みだけ残った日も含む）
  const rests: RestRecord[] = unwrap(restResult, '休みの取得').map((rest) => ({
    id: rest.id,
    clubId,
    date: rest.date,
    matchNo: rest.match_no,
  }));

  const records = matches.map((match) => toMatchRecord(match, playerId, teams));
  const opponentIds = new Set(records.map((record) => record.opponentId));
  const opponents: Opponent[] = [...opponentIds].map((id) => {
    const player = players.get(id);
    return {
      id,
      clubId,
      name: player?.name ?? UNKNOWN_PLAYER_NAME,
      kana: player?.name_kana ?? '',
      deleted: player?.deleted_at != null,
    };
  });

  return {
    playerName: players.get(playerId)?.name ?? UNKNOWN_PLAYER_NAME,
    records,
    rests,
    opponents,
  };
}

function compareNewestFirst(a: MatchRecord | RestRecord, b: MatchRecord | RestRecord): number {
  return compareMatchesNewestFirst(
    { date: a.date, match_no: a.matchNo, id: a.id },
    { date: b.date, match_no: b.matchNo, id: b.id },
  );
}

/**
 * ログインした本人の記録を，所属するすべてのかるた会から読む．
 *
 * RLS はかるた会のメンバーに会の全対戦の閲覧を許しているので，「自分の対戦だけ」に絞るのはここの責任になる．
 * 自分の選手は必ずログインユーザーの memberships から求め，画面からは会・選手の ID を受け取らない
 */
export async function loadPersonalRecords(supabase: Client): Promise<LoadRecordsResult> {
  try {
    const login = await getLoginState(supabase);
    // 認証サーバーにつながらないだけのときは，ログアウト扱いにせず読み込み失敗として再試行できるようにする
    if (login.status === 'unavailable') throw new Error('ログインを確かめられません');
    if (login.status === 'signed-out') return { status: 'signed-out' };
    const userId = login.user.id;

    const { data: memberships, error } = await supabase
      .from('memberships')
      .select('org_id, player_id, organizations(name)')
      .eq('user_id', userId)
      .order('created_at', { ascending: true });
    if (error) throw new Error(`所属の取得: ${error.message}`);

    const linked: OwnPlayer[] = [];
    const unlinkedClubNames: string[] = [];
    for (const membership of memberships) {
      const clubName = membership.organizations?.name ?? '';
      if (membership.player_id) {
        linked.push({ clubId: membership.org_id, clubName, playerId: membership.player_id });
      } else {
        unlinkedClubNames.push(clubName);
      }
    }
    if (linked.length === 0) return { status: 'not-linked', clubNames: unlinkedClubNames };

    const loaded = await Promise.all(
      linked.map(async (own) => ({ own, data: await loadClub(supabase, own) })),
    );

    return {
      status: 'ok',
      records: {
        userId,
        today: jstDateKey(new Date()),
        clubs: loaded.map(({ own, data }) => ({
          id: own.clubId,
          name: own.clubName,
          playerName: data.playerName,
        })),
        unlinkedClubNames,
        opponents: loaded.flatMap(({ data }) => data.opponents),
        matches: loaded.flatMap(({ data }) => data.records).sort(compareNewestFirst),
        rests: loaded.flatMap(({ data }) => data.rests).sort(compareNewestFirst),
      },
    };
  } catch (error) {
    console.error('Failed to load personal records:', error);
    return { status: 'error' };
  }
}

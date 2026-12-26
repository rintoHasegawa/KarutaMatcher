import type { PlayerStatistics } from '@/types/statistics';
import type { Match, Player } from '@/types/tables';
import { calculateStatistics } from '@/utils/statistics-calculator';
import type { MatchRecord, Opponent } from '@personal/types/records';

/** 対戦数・勝敗・勝率のまとめ */
export type Summary = {
  /** 対戦数（未記録を含む） */
  matches: number;
  wins: number;
  losses: number;
  unrecorded: number;
  /** 勝率（%．小数第 1 位）．未記録は分母に入れない */
  winRate: number;
};

const EMPTY_SUMMARY: Summary = { matches: 0, wins: 0, losses: 0, unrecorded: 0, winRate: 0 };

/** かるた会ごとに違う自分の選手 ID を，合算のためにそろえた仮の ID */
const SELF_ID = 'self';

function toMatchRow(record: MatchRecord): Match {
  const winnerId = { win: SELF_ID, loss: record.opponentId, unrecorded: null }[record.result];
  return {
    id: record.id,
    org_id: record.clubId,
    date: record.date,
    match_no: record.matchNo,
    player1_id: SELF_ID,
    player2_id: record.opponentId,
    player1_rank: record.myRank,
    player2_rank: record.opponentRank,
    winner_id: winnerId,
    card_diff: record.cardDiff,
    note: record.note,
    is_locked: false,
    team_match_id: null,
    updated_by: null,
  };
}

/** 統計の計算が使う列（id・名前・削除日時）だけを意味のある値で埋めた選手の行 */
function toPlayerRow(id: string, name: string, kana: string, deleted: boolean): Player {
  return {
    id,
    name,
    name_kana: kana,
    deleted_at: deleted ? '' : null,
    rank: '',
  } as Player;
}

/**
 * 自分の統計を，かるた会アプリの統計と同じ計算（calculateStatistics）で求める．
 * 計算を書き写さず，自分の ID をそろえた行に直して渡す．複数のかるた会を合わせても勝率を正しく丸められる
 * @returns 対戦が無ければ null
 */
export function calculateOwnStatistics(
  records: MatchRecord[],
  opponents: Opponent[] = [],
): PlayerStatistics | null {
  const players = [
    toPlayerRow(SELF_ID, '', '', false),
    ...opponents.map((o) => toPlayerRow(o.id, o.name, o.kana, o.deleted)),
  ];
  const [own] = calculateStatistics(
    records.map(toMatchRow),
    players,
    (player) => player.id === SELF_ID,
  );
  return own ?? null;
}

/** 対戦数・勝敗・勝率をまとめる（未記録・団体戦の扱いはかるた会アプリの統計と同じ） */
export function summarize(records: MatchRecord[]): Summary {
  const own = calculateOwnStatistics(records);
  if (!own) return EMPTY_SUMMARY;
  return {
    matches: own.matchesPlayed,
    wins: own.wins,
    losses: own.losses,
    unrecorded: own.unrecorded,
    winRate: own.winRate,
  };
}

/** 項目ごとに分けてまとめた結果 */
export type GroupSummary<K> = { key: K; summary: Summary };

/** 対戦を項目ごとに分けてまとめる（並びは最初に出てきた順） */
export function summarizeBy<K>(
  records: MatchRecord[],
  keyOf: (record: MatchRecord) => K,
): GroupSummary<K>[] {
  const groups = new Map<K, MatchRecord[]>();
  for (const record of records) {
    const key = keyOf(record);
    const group = groups.get(key);
    if (group) group.push(record);
    else groups.set(key, [record]);
  }
  return [...groups].map(([key, group]) => ({ key, summary: summarize(group) }));
}

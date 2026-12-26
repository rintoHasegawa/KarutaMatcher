import { createPlayerKeywordMatcher } from '@/utils/player-search';
import { mapById } from '@/utils/collection';
import { MIN_MATCHES_FOR_AFFINITY, UNKNOWN_PLAYER_NAME } from '@personal/constants/records';
import type { MatchRecord, Opponent } from '@personal/types/records';
import { summarizeBy, type Summary } from '@personal/utils/summary';

/** 相手 1 人との成績 */
export type OpponentSummary = {
  opponent: Opponent;
  summary: Summary;
  /** 最後に対戦した日（YYYY-MM-DD） */
  lastDate: string;
};

/** 相手の並べ替えの選択肢（表示順） */
export const OPPONENT_SORT_OPTIONS = [
  { value: 'matches', label: '対戦が多い順' },
  { value: 'recent', label: '最近対戦した順' },
  { value: 'win-rate-desc', label: '勝率が高い順' },
  { value: 'win-rate-asc', label: '勝率が低い順' },
  { value: 'name', label: '名前順' },
] as const;

export type OpponentSort = (typeof OPPONENT_SORT_OPTIONS)[number]['value'];

/** 勝敗が記録された対戦の数 */
export function recordedCount({ wins, losses }: Summary): number {
  return wins + losses;
}

/**
 * 相手ごとの成績をまとめる（対戦の多い順）
 * @param records - 新しい順
 */
export function summarizeOpponents(
  records: MatchRecord[],
  opponents: Opponent[],
): OpponentSummary[] {
  const opponentMap = mapById(opponents);
  const lastDates = new Map<string, string>();
  for (const record of records) {
    if (!lastDates.has(record.opponentId)) lastDates.set(record.opponentId, record.date);
  }
  const clubIds = new Map(records.map((record) => [record.opponentId, record.clubId]));
  return sortOpponents(
    summarizeBy(records, (record) => record.opponentId).map(({ key, summary }) => ({
      opponent: opponentMap.get(key) ?? {
        id: key,
        clubId: clubIds.get(key) ?? '',
        name: UNKNOWN_PLAYER_NAME,
        kana: '',
        deleted: false,
      },
      summary,
      lastDate: lastDates.get(key) ?? '',
    })),
    'matches',
  );
}

/** 相手を並べ替える（勝率順では，勝敗の記録が無い相手を最後に置く） */
export function sortOpponents(items: OpponentSummary[], sort: OpponentSort): OpponentSummary[] {
  const byMatches = (a: OpponentSummary, b: OpponentSummary) =>
    b.summary.matches - a.summary.matches;
  const byWinRate = (direction: 1 | -1) => (a: OpponentSummary, b: OpponentSummary) => {
    const aHas = recordedCount(a.summary) > 0;
    const bHas = recordedCount(b.summary) > 0;
    if (aHas !== bHas) return aHas ? -1 : 1;
    return direction * (a.summary.winRate - b.summary.winRate) || byMatches(a, b);
  };
  const comparators: Record<OpponentSort, (a: OpponentSummary, b: OpponentSummary) => number> = {
    matches: byMatches,
    recent: (a, b) => b.lastDate.localeCompare(a.lastDate) || byMatches(a, b),
    'win-rate-desc': byWinRate(-1),
    'win-rate-asc': byWinRate(1),
    name: (a, b) => a.opponent.kana.localeCompare(b.opponent.kana, 'ja'),
  };
  return [...items].sort(comparators[sort]);
}

/** 名前・よみ・ローマ字で相手を探す（かるた会アプリの選手の検索と同じ照合） */
export function searchOpponents(items: OpponentSummary[], keyword: string): OpponentSummary[] {
  const matches = createPlayerKeywordMatcher(keyword.trim());
  return items.filter(({ opponent }) => matches({ name: opponent.name, name_kana: opponent.kana }));
}

/** よく当たる相手・得意な相手・苦手な相手（該当がいなければ null） */
export type OpponentHighlights = {
  mostPlayed: OpponentSummary | null;
  strongest: OpponentSummary | null;
  toughest: OpponentSummary | null;
};

/**
 * 目立つ相手を選ぶ．
 * 得意・苦手は，勝敗が MIN_MATCHES_FOR_AFFINITY 試合以上記録され，勝率が 50% を上回る・下回る相手に限る
 * @param items - 対戦の多い順（同じ勝率なら対戦の多い相手を選ぶ）
 */
export function pickHighlights(items: OpponentSummary[]): OpponentHighlights {
  const candidates = items.filter(
    ({ summary }) => recordedCount(summary) >= MIN_MATCHES_FOR_AFFINITY,
  );
  const [best] = sortOpponents(
    candidates.filter(({ summary }) => summary.wins > summary.losses),
    'win-rate-desc',
  );
  const [worst] = sortOpponents(
    candidates.filter(({ summary }) => summary.wins < summary.losses),
    'win-rate-asc',
  );
  // 1 回ずつしか当たっていない相手を「よく当たる」とは言わない
  const mostPlayed = items[0] && items[0].summary.matches >= 2 ? items[0] : null;
  return { mostPlayed, strongest: best ?? null, toughest: worst ?? null };
}

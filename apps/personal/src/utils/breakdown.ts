import { RANK_VALUES } from '@/constants/match';
import type { MatchRecord } from '@personal/types/records';
import { summarizeBy, type GroupSummary } from '@personal/utils/summary';

/** 自分より上の級・同じ級・下の級 */
export type RankRelation = 'higher' | 'same' | 'lower';

const RELATION_ORDER: RankRelation[] = ['higher', 'same', 'lower'];

/** 対戦した時点の級で，相手が自分より上かを決める（級が分からなければ null） */
export function rankRelation(record: MatchRecord): RankRelation | null {
  const mine = RANK_VALUES[record.myRank];
  const theirs = RANK_VALUES[record.opponentRank];
  if (mine === undefined || theirs === undefined) return null;
  if (mine === theirs) return 'same';
  // A 級が 0 で最上位
  return theirs < mine ? 'higher' : 'lower';
}

/** 相手の級が自分より上・同じ・下かで分けた成績（対戦の無い区分は出さない） */
export function summarizeByRankRelation(records: MatchRecord[]): GroupSummary<RankRelation>[] {
  const groups = summarizeBy(records, rankRelation);
  return RELATION_ORDER.flatMap((key) => {
    const group = groups.find((g) => g.key === key);
    return group ? [{ key, summary: group.summary }] : [];
  });
}

/** 自分がその級だったときの成績（級の高い順） */
export function summarizeByMyRank(records: MatchRecord[]): GroupSummary<string>[] {
  return summarizeBy(records, (record) => record.myRank).sort(
    (a, b) => (RANK_VALUES[a.key] ?? Infinity) - (RANK_VALUES[b.key] ?? Infinity),
  );
}

/** その日の第何試合かで分けた成績（試合番号順） */
export function summarizeByMatchNo(records: MatchRecord[]): GroupSummary<number>[] {
  return summarizeBy(records, (record) => record.matchNo).sort((a, b) => a.key - b.key);
}

/** 団体戦（true）と個人戦（false）に分けた成績 */
export function summarizeByTeamMatch(records: MatchRecord[]): GroupSummary<boolean>[] {
  return summarizeBy(records, (record) => record.teamMatchLabel !== null).sort(
    (a, b) => Number(a.key) - Number(b.key),
  );
}

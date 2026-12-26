import { mapById } from '@/utils/collection';
import { createPlayerKeywordMatcher } from '@/utils/player-search';
import type { MatchRecord, MatchResult, Opponent } from '@personal/types/records';

/** 履歴の勝敗の絞り込みの選択肢（表示順） */
export const RESULT_FILTER_OPTIONS = [
  { value: 'all', label: 'すべて' },
  { value: 'win', label: '勝ち' },
  { value: 'loss', label: '負け' },
  { value: 'unrecorded', label: '未記録' },
] as const satisfies readonly { value: MatchResult | 'all'; label: string }[];

export type ResultFilter = (typeof RESULT_FILTER_OPTIONS)[number]['value'];

/** 履歴を勝敗と相手（名前・よみ・ローマ字）で絞り込む */
export function filterHistory(
  records: MatchRecord[],
  opponents: Opponent[],
  { result, keyword }: { result: ResultFilter; keyword: string },
): MatchRecord[] {
  const matchesKeyword = createPlayerKeywordMatcher(keyword.trim());
  const opponentMap = mapById(opponents);
  return records.filter((record) => {
    if (result !== 'all' && record.result !== result) return false;
    const opponent = opponentMap.get(record.opponentId);
    return matchesKeyword({ name: opponent?.name ?? '', name_kana: opponent?.kana ?? '' });
  });
}

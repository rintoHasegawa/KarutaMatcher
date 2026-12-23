/**
 * 選手の並べ替えと，並べ替えの種類ごとの見出しでのまとめ（純粋関数）
 */

import { RANK_VALUES } from '@/constants/match';
import { KANA_ROWS, UNSET_GRADE_LABEL } from '@/constants/player';
import { RANK_LABELS } from '@/constants/rank';
import type { Rank } from '@/constants/rank';
import type { SortField } from '@/constants/sort';
import { toHiragana } from '@/utils/kana';

import type { MatchPlayer } from './types';

/** 見出しごとにまとめた選手 */
export type PlayerGroup = { label: string; players: MatchPlayer[] };

/** 選手リストを指定フィールドで並べ替える（元配列は変更しない） */
export function sortPlayers(list: MatchPlayer[], sortField: SortField): MatchPlayer[] {
  return [...list].sort((a, b) => {
    switch (sortField) {
      case 'rank':
        return (RANK_VALUES[a.rank] ?? 0) - (RANK_VALUES[b.rank] ?? 0);
      case 'grade':
        return (a.gradeSortOrder ?? Infinity) - (b.gradeSortOrder ?? Infinity);
      default:
        return a.name_kana.localeCompare(b.name_kana);
    }
  });
}

/** よみの先頭の文字が五十音のどの行か（濁点・半濁点は外して見る．かなで始まらなければ「その他」） */
function kanaRowLabel(nameKana: string): string {
  const first = toHiragana(nameKana.trim()).normalize('NFD').charAt(0);
  return KANA_ROWS.find((row) => first !== '' && row.chars.includes(first))?.label ?? 'その他';
}

function groupLabel(player: MatchPlayer, sortField: SortField): string {
  switch (sortField) {
    case 'rank':
      return RANK_LABELS[player.rank as Rank] ?? player.rank;
    case 'grade':
      return player.gradeLabel ?? UNSET_GRADE_LABEL;
    default:
      return kanaRowLabel(player.name_kana);
  }
}

/**
 * 選手を並べ替えの種類に応じた見出し（級・区分・よみの行）ごとにまとめる．
 * 見出しは並べ替えた順，見出しの中はよみの順に並ぶ
 */
export function groupPlayers(list: MatchPlayer[], sortField: SortField): PlayerGroup[] {
  const groups = new Map<string, MatchPlayer[]>();
  for (const player of sortPlayers(sortPlayers(list, 'name'), sortField)) {
    const label = groupLabel(player, sortField);
    const members = groups.get(label);
    if (members) members.push(player);
    else groups.set(label, [player]);
  }
  return [...groups].map(([label, players]) => ({ label, players }));
}

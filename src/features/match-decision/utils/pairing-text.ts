/**
 * 決めた組み合わせを，LINE 等に貼って参加者に伝える文章にする（純粋関数）
 */

import { individualPairIndices, teamGroupPairIndices } from './team-pair-indices';
import type { MatchPair, MatchPlayer, TeamGroup } from './types';

/** 文章にする組み合わせ */
export type Pairing = {
  pairs: MatchPair[];
  /** ペアが 1 組以上ある団体戦（activeTeamGroups で絞ったもの） */
  teamGroups: TeamGroup[];
  restPlayer: MatchPlayer | null;
};

type PairingTextInput = Pairing & {
  /** 対戦の日付（YYYY-MM-DD．未確定なら null） */
  date: string | null;
  /** 試合番号（未取得なら null） */
  matchNo: number | null;
  /** ペアにも休みにも入っていない参加者（表示する順） */
  unmatchedPlayers?: MatchPlayer[];
};

/** 日付だけの値なので，端末のタイムゾーンで前後の日にずれないよう UTC で読む */
const weekdayFormatter = new Intl.DateTimeFormat('ja-JP', { weekday: 'short', timeZone: 'UTC' });

function formatDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${weekdayFormatter.format(d)})`;
}

function joinNames(players: MatchPlayer[]): string {
  return players.map((p) => p.name).join('、');
}

/**
 * 組み合わせを文章にする（日付・試合番号，団体戦，個人戦，休み・未対戦の順に空行で区切る）．
 * 参加者に見せるものなので，希望・級差・固定・備考などの内部の情報は入れない
 */
export function buildPairingText({
  date,
  matchNo,
  pairs,
  teamGroups,
  restPlayer,
  unmatchedPlayers = [],
}: PairingTextInput): string {
  const pairLines = (indices: number[]) => indices.map((i) => `${pairs[i].player1.name} - ${pairs[i].player2.name}`);

  const heading = [date !== null ? formatDate(date) : '', matchNo !== null ? `第${matchNo}試合` : '']
    .filter(Boolean)
    .join(' ');
  const teamBlocks = teamGroups.map((group) => [
    `【団体戦】${group.team1Name} vs ${group.team2Name}`,
    ...pairLines(teamGroupPairIndices(pairs, group.id)),
  ]);
  const individualLines = pairLines(individualPairIndices(pairs, new Set(teamGroups.map((g) => g.id))));
  const individualBlock =
    teamGroups.length > 0 && individualLines.length > 0 ? ['【個人戦】', ...individualLines] : individualLines;
  const othersBlock = [
    ...(restPlayer ? [`休み: ${restPlayer.name}`] : []),
    ...(unmatchedPlayers.length > 0 ? [`未対戦: ${joinNames(unmatchedPlayers)}`] : []),
  ];

  return [heading ? [heading] : [], ...teamBlocks, individualBlock, othersBlock]
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.join('\n'))
    .join('\n\n');
}

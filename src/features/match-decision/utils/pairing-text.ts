/**
 * 決めた組み合わせを，参加者に伝える内容（LINE 等に貼る文章・大きな表示）にする（純粋関数）
 */

import { individualPairIndices, teamGroupPairIndices } from './team-pair-indices';
import type { MatchPair, MatchPlayer, TeamGroup } from './types';

/** 参加者に伝える組み合わせ */
export type Pairing = {
  pairs: MatchPair[];
  /** ペアが 1 組以上ある団体戦（activeTeamGroups で絞ったもの） */
  teamGroups: TeamGroup[];
  restPlayer: MatchPlayer | null;
};

/** 参加者に伝える内容のもと（組み合わせと，日付・試合番号・未対戦の選手） */
export type PairingInput = Pairing & {
  /** 対戦の日付（YYYY-MM-DD．未確定なら null） */
  date: string | null;
  /** 試合番号（未取得なら null） */
  matchNo: number | null;
  /** ペアにも休みにも入っていない参加者（表示する順） */
  unmatchedPlayers?: MatchPlayer[];
};

/** 参加者に伝える内容のまとまり（団体戦 1 つ，または個人戦） */
export type PairingBlock = {
  key: string;
  /** 見出し（団体戦が無いときの個人戦は null） */
  title: string | null;
  pairs: { key: string; name1: string; name2: string }[];
};

/** 参加者に伝える内容．文章と大きな表示で内容・順番がずれないよう，どちらもこれから作る */
export type PairingSheet = {
  /** 日付・試合番号（どちらも分からなければ空文字） */
  heading: string;
  /** 団体戦，個人戦の順 */
  blocks: PairingBlock[];
  /** 休み・未対戦の行 */
  others: string[];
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
 * 組み合わせから，参加者に伝える内容を取り出す．
 * 参加者に見せるものなので，希望・級差・固定・備考などの内部の情報は入れない
 */
export function buildPairingSheet({
  date,
  matchNo,
  pairs,
  teamGroups,
  restPlayer,
  unmatchedPlayers = [],
}: PairingInput): PairingSheet {
  const toPairs = (indices: number[]): PairingBlock['pairs'] =>
    indices.map((i) => {
      const { player1, player2 } = pairs[i];
      return { key: `${player1.id}-${player2.id}`, name1: player1.name, name2: player2.name };
    });

  const heading = [date !== null ? formatDate(date) : '', matchNo !== null ? `第${matchNo}試合` : '']
    .filter(Boolean)
    .join(' ');
  const teamBlocks = teamGroups.map((group) => ({
    key: group.id,
    title: `【団体戦】${group.team1Name} vs ${group.team2Name}`,
    pairs: toPairs(teamGroupPairIndices(pairs, group.id)),
  }));
  const individualPairs = toPairs(individualPairIndices(pairs, new Set(teamGroups.map((g) => g.id))));
  const individualBlocks =
    individualPairs.length > 0
      ? [{ key: 'individual', title: teamGroups.length > 0 ? '【個人戦】' : null, pairs: individualPairs }]
      : [];

  return {
    heading,
    blocks: [...teamBlocks, ...individualBlocks],
    others: [
      ...(restPlayer ? [`休み: ${restPlayer.name}`] : []),
      ...(unmatchedPlayers.length > 0 ? [`未対戦: ${joinNames(unmatchedPlayers)}`] : []),
    ],
  };
}

/** 組み合わせを文章にする（日付・試合番号，団体戦，個人戦，休み・未対戦の順に空行で区切る） */
export function buildPairingText(input: PairingInput): string {
  const { heading, blocks, others } = buildPairingSheet(input);
  const blockLines = blocks.map(({ title, pairs }) => [
    ...(title !== null ? [title] : []),
    ...pairs.map(({ name1, name2 }) => `${name1} - ${name2}`),
  ]);

  return [heading ? [heading] : [], ...blockLines, others]
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.join('\n'))
    .join('\n\n');
}

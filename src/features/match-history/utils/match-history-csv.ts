import { DELETED_PLAYER_LABEL } from '@/constants/player';
import type { Player } from '@/types/tables';
import { buildCsv, type CsvCell } from '@/utils/csv';
import { formatDateRange, type DateRange } from '@/utils/month';

import type { MatchWithPlayers, TeamMatchMap } from './types';

/** 画面（MatchHistoryTable）と同じ選手名の表記 */
function playerLabel(player: Player | null): string {
  if (!player) return '不明';
  return player.deleted_at ? `${player.name}${DELETED_PLAYER_LABEL}` : player.name;
}

function winnerLabel(match: MatchWithPlayers): string | null {
  if (match.winner_id === null) return null;
  return playerLabel(match.winner_id === match.player1_id ? match.player1 : match.player2);
}

function teamLabel(match: MatchWithPlayers, teamMatchMap: TeamMatchMap): string | null {
  const team = match.team_match_id ? teamMatchMap.get(match.team_match_id) : undefined;
  return team ? `${team.team1_name} vs ${team.team2_name}` : null;
}

/** 対戦履歴の CSV の列（見出しと値の取り出し方） */
const COLUMNS: readonly {
  header: string;
  value: (match: MatchWithPlayers, teamMatchMap: TeamMatchMap) => CsvCell;
}[] = [
  { header: '日付', value: (m) => m.date },
  { header: '試合番号', value: (m) => m.match_no },
  { header: '選手1', value: (m) => playerLabel(m.player1) },
  { header: '選手1の級', value: (m) => m.player1_rank },
  { header: '選手2', value: (m) => playerLabel(m.player2) },
  { header: '選手2の級', value: (m) => m.player2_rank },
  { header: '勝者', value: winnerLabel },
  { header: '枚数差', value: (m) => m.card_diff },
  { header: '団体戦', value: teamLabel },
  { header: '備考', value: (m) => m.note },
];

/** 対戦履歴の CSV を，日付・試合番号の昇順で組み立てる（同じ試合の中のペアは受け取った順のまま） */
export function buildMatchHistoryCsv(
  matches: readonly MatchWithPlayers[],
  teamMatchMap: TeamMatchMap,
): string {
  const sorted = [...matches].sort(
    (a, b) => a.date.localeCompare(b.date) || a.match_no - b.match_no,
  );
  return buildCsv(
    COLUMNS.map((column) => column.header),
    sorted.map((match) => COLUMNS.map((column) => column.value(match, teamMatchMap))),
  );
}

/** 対戦履歴の CSV のファイル名（例: 対戦履歴_2026年12月.csv） */
export function matchHistoryCsvFileName(range: DateRange): string {
  return `対戦履歴_${formatDateRange(range)}.csv`;
}

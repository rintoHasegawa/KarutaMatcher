import {
  ACTIVE_PLAYER_LABEL,
  GUEST_PLAYER_LABEL,
  INACTIVE_PLAYER_LABEL,
  REGULAR_PLAYER_LABEL,
  UNSET_GRADE_LABEL,
} from '@/constants/player';
import { RANK_LABELS, type Rank } from '@/constants/rank';
import { buildCsv, type CsvCell } from '@/utils/csv';

import type { PlayerWithGrade } from '../hooks/use-players';

/** 選手一覧の CSV のファイル名 */
export const PLAYER_LIST_CSV_FILE_NAME = '選手一覧.csv';

/** 選手一覧の CSV の列（見出しと値の取り出し方） */
const COLUMNS: readonly { header: string; value: (player: PlayerWithGrade) => CsvCell }[] = [
  { header: '名前', value: (p) => p.name },
  { header: 'よみ', value: (p) => p.name_kana },
  { header: '級', value: (p) => RANK_LABELS[p.rank as Rank] ?? p.rank },
  { header: '区分', value: (p) => p.grade_options?.label ?? UNSET_GRADE_LABEL },
  { header: '種別', value: (p) => (p.is_guest ? GUEST_PLAYER_LABEL : REGULAR_PLAYER_LABEL) },
  { header: '所属かるた会名', value: (p) => (p.is_guest ? p.guest_org_name : null) },
  { header: '状態', value: (p) => (p.is_active ? ACTIVE_PLAYER_LABEL : INACTIVE_PLAYER_LABEL) },
];

/** 選手一覧の CSV を，受け取った順のまま組み立てる */
export function buildPlayerListCsv(players: readonly PlayerWithGrade[]): string {
  return buildCsv(
    COLUMNS.map((column) => column.header),
    players.map((player) => COLUMNS.map((column) => column.value(player))),
  );
}

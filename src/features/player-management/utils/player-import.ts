import { UNSET_GRADE_LABEL } from '@/constants/player';
import { DEFAULT_RANK, RANK_LABELS, type Rank } from '@/constants/rank';
import {
  isRank,
  parseGuestOrgName,
  parsePlayerName,
  parsePlayerNameKana,
} from '@/lib/api/player-validation';

import { parseTableText } from './parse-table-text';

/** 貼り付ける表の列（この順に並べる） */
export const PLAYER_IMPORT_COLUMNS = ['名前', 'よみ', '級', '区分', '所属かるた会名'] as const;

/** 1 行目の最初のマスがこれらなら，見出しとみなして読み飛ばす */
const NAME_HEADERS = new Set(['名前', '氏名', '選手名', 'お名前']);

type ImportGradeOption = { id: string; label: string };

/** 貼り付けた 1 行の解釈の結果 */
export type PlayerImportRow = {
  /** 貼り付けた表の中の行番号（見出し・空の行も数える．1 始まり） */
  line: number;
  name: string;
  nameKana: string;
  /** 級（解釈できなければ，書かれていた文字のまま） */
  rank: string;
  /** 区分の表示名（未設定は空．見つからなければ，書かれていた文字のまま） */
  gradeLabel: string;
  gradeOptionId: string | null;
  /** 所属かるた会名（空ならゲストではない） */
  guestOrgName: string;
  errors: string[];
  /** 名前を比べるときの形（空白・全角半角の違いを無くしたもの） */
  nameKey: string;
};

/** 名前が同じ選手かを比べるための形にする */
export function playerNameKey(name: string): string {
  return name.normalize('NFKC').replace(/\s/g, '');
}

function parseRankCell(cell: string): { value: Rank } | { error: string } {
  const text = playerNameKey(cell).toUpperCase();
  if (text === '') return { value: DEFAULT_RANK };
  const rank = text.replace(/級$/, '');
  return isRank(rank) ? { value: rank } : { error: `級「${cell.trim()}」は A〜F で入力してください` };
}

function parseGradeCell(
  cell: string,
  gradeOptions: readonly ImportGradeOption[],
): { value: ImportGradeOption | null } | { error: string } {
  const label = cell.trim();
  if (label === '') return { value: null };
  const exact = gradeOptions.filter((g) => g.label === label);
  // 全角半角・空白だけが違う区分を取り違えないよう，そのまま一致するものを優先する
  const found =
    exact.length > 0 ? exact : gradeOptions.filter((g) => playerNameKey(g.label) === playerNameKey(label));
  if (found.length === 1) return { value: found[0] };
  if (found.length > 1) return { error: `区分「${label}」が複数あり、どれか決められません` };
  // 選手一覧と CSV 出力では，区分の無い選手を「未設定」と表示する
  if (label === UNSET_GRADE_LABEL) return { value: null };
  return { error: `区分「${label}」はこの会にありません` };
}

function parseRow(cells: string[], line: number, gradeOptions: readonly ImportGradeOption[]): PlayerImportRow {
  const [nameCell = '', kanaCell = '', rankCell = '', gradeCell = '', orgCell = ''] = cells;
  // 登録画面の名前の欄と同じく，姓と名の間の空白は除く
  const name = nameCell.replace(/\s/g, '');
  // 半角カタカナのよみも受け付ける（カタカナは parsePlayerNameKana がひらがなに直す）
  const nameKana = playerNameKey(kanaCell);
  const guestOrgName = orgCell.replace(/\s+/g, ' ');

  const parsedName = parsePlayerName(name);
  const parsedKana = parsePlayerNameKana(nameKana);
  const rank = parseRankCell(rankCell);
  const grade = parseGradeCell(gradeCell, gradeOptions);
  const guestOrg = parseGuestOrgName(guestOrgName);
  const errors = [parsedName, parsedKana, rank, grade, guestOrg].flatMap((r) => ('error' in r ? [r.error] : []));
  // 列の並びが違う表（選手一覧の CSV 等）を，別の列の値で登録しない
  if (cells.slice(PLAYER_IMPORT_COLUMNS.length).some((cell) => cell.trim() !== '')) {
    errors.push(`列が多すぎます（${PLAYER_IMPORT_COLUMNS.join('・')} の順に並べてください）`);
  }

  return {
    line,
    name: 'value' in parsedName ? parsedName.value : name,
    nameKana: 'value' in parsedKana ? parsedKana.value : nameKana,
    rank: 'value' in rank ? rank.value : rankCell.trim(),
    gradeLabel: 'value' in grade ? (grade.value?.label ?? '') : gradeCell.trim(),
    gradeOptionId: 'value' in grade ? (grade.value?.id ?? null) : null,
    guestOrgName: 'value' in guestOrg ? (guestOrg.value ?? '') : guestOrgName.trim(),
    errors,
    nameKey: playerNameKey(name),
  };
}

/** 貼り付けた文字を選手の行として解釈する（空の行と，1 行目の見出しは読み飛ばす） */
export function parsePlayerImport(text: string, gradeOptions: readonly ImportGradeOption[]): PlayerImportRow[] {
  const rows = parseTableText(text)
    .map((cells, i) => ({ cells, line: i + 1 }))
    .filter(({ cells }) => cells.some((cell) => cell.trim() !== ''));
  const hasHeader = rows.length > 0 && NAME_HEADERS.has(playerNameKey(rows[0].cells[0]));
  return rows.slice(hasHeader ? 1 : 0).map(({ cells, line }) => parseRow(cells, line, gradeOptions));
}

/** 級の表記（解釈できなかった級は，書かれていた文字のまま） */
export function importRankLabel(rank: string): string {
  return isRank(rank) ? RANK_LABELS[rank] : rank;
}

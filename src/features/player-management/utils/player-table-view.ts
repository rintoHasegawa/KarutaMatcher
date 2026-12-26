import { GUEST_PLAYER_LABEL, REGULAR_PLAYER_LABEL, UNSET_GRADE_LABEL } from '@/constants/player';
import { RANK_LABELS, RANKS } from '@/constants/rank';
import type { Rank } from '@/constants/rank';

import type { PlayerWithGrade } from '../hooks/use-players';

/** 見出しで絞り込める列 */
export type PlayerFilterColumn = 'grade' | 'rank' | 'kind';

/** 見出しで並べ替えられる列（SortField をすべて含むため，設定のソート順をそのまま初期値にできる） */
export type PlayerSortColumn = 'name' | PlayerFilterColumn;

/** 選手一覧の並び順 */
export type PlayerSort = { column: PlayerSortColumn; direction: 'asc' | 'desc' };

/** 絞り込みの選択肢 */
export type PlayerFilterOption = {
  /** 列の中で一意な内部の値（表示名が同じでも別の値なら区別する） */
  value: string;
  label: string;
  /** 列の中での並び順 */
  order: number;
};

/**
 * 列ごとの選択中の選択肢．空の列は絞り込まない．
 * 検索等で一覧から消えた値も選択肢に出し続けられるよう，値だけでなく表示名と並び順も持つ
 */
export type PlayerColumnFilters = Record<PlayerFilterColumn, PlayerFilterOption[]>;

/** 絞り込みなしの状態 */
export const EMPTY_PLAYER_FILTERS: PlayerColumnFilters = { grade: [], rank: [], kind: [] };

const UNSET_GRADE_OPTION: PlayerFilterOption = {
  value: 'unset',
  label: UNSET_GRADE_LABEL,
  order: Number.MAX_SAFE_INTEGER,
};

// 所属かるた会名が「正規」「ゲスト」でも混ざらないよう，会名の値には接頭辞を付ける
const GUEST_ORG_VALUE_PREFIX = 'guest-org:';
const REGULAR_OPTION: PlayerFilterOption = { value: 'regular', label: REGULAR_PLAYER_LABEL, order: 0 };
const GUEST_ORG_ORDER = 1;
const GUEST_WITHOUT_ORG_OPTION: PlayerFilterOption = { value: 'guest', label: GUEST_PLAYER_LABEL, order: 2 };

const labelCollator = new Intl.Collator('ja');

/** 選手のその列の値を，絞り込みの選択肢の形で返す */
export function getPlayerFilterOption(player: PlayerWithGrade, column: PlayerFilterColumn): PlayerFilterOption {
  switch (column) {
    case 'grade':
      if (!player.grade_option_id || !player.grade_options) return UNSET_GRADE_OPTION;
      return {
        value: player.grade_option_id,
        label: player.grade_options.label,
        order: player.grade_options.sort_order,
      };
    case 'rank': {
      const rank = player.rank as Rank;
      return { value: rank, label: RANK_LABELS[rank], order: RANKS.indexOf(rank) };
    }
    case 'kind':
      if (!player.is_guest) return REGULAR_OPTION;
      if (!player.guest_org_name) return GUEST_WITHOUT_ORG_OPTION;
      return {
        value: `${GUEST_ORG_VALUE_PREFIX}${player.guest_org_name}`,
        label: player.guest_org_name,
        order: GUEST_ORG_ORDER,
      };
  }
}

/**
 * 絞り込みの選択肢を並び順どおりに返す
 * @param players - 列の絞り込みを掛ける前の一覧
 * @param selected - 選択中の選択肢（一覧から消えていても，解除できるよう選択肢に残す）
 */
export function getPlayerFilterOptions(
  players: PlayerWithGrade[],
  column: PlayerFilterColumn,
  selected: PlayerFilterOption[],
): PlayerFilterOption[] {
  const options = new Map(selected.map((option) => [option.value, option]));
  // 選択後に区分の名前や順番が変わることがあるため，一覧にある値は今の一覧の内容で上書きする
  for (const player of players) {
    const option = getPlayerFilterOption(player, column);
    options.set(option.value, option);
  }
  return [...options.values()].sort((a, b) => a.order - b.order || labelCollator.compare(a.label, b.label));
}

/** 列の絞り込みを掛ける（同じ列の中は OR，列をまたぐと AND） */
export function filterPlayers(players: PlayerWithGrade[], filters: PlayerColumnFilters): PlayerWithGrade[] {
  const conditions = (Object.keys(filters) as PlayerFilterColumn[])
    .filter((column) => filters[column].length > 0)
    .map((column) => ({ column, values: new Set(filters[column].map((option) => option.value)) }));

  return players.filter((player) =>
    conditions.every(({ column, values }) => values.has(getPlayerFilterOption(player, column).value)),
  );
}

/** 並べ替えに使う値（比べるたびに作り直さないよう，選手ごとに 1 回だけ求める） */
type PlayerSortKeys = { kanaOrder: number } & Record<PlayerFilterColumn, PlayerFilterOption>;

/** 1 つの列で 2 人の選手を比べる */
function comparePlayerColumn(
  a: PlayerSortKeys,
  b: PlayerSortKeys,
  { column, direction }: PlayerSort,
): number {
  const sign = direction === 'asc' ? 1 : -1;
  if (column === 'name') return sign * (a.kanaOrder - b.kanaOrder);

  const optionA = a[column];
  const optionB = b[column];
  if (optionA.value === optionB.value) return 0;
  // 区分の「未設定」は，降順でも最後に置く
  if (optionA === UNSET_GRADE_OPTION) return 1;
  if (optionB === UNSET_GRADE_OPTION) return -1;
  const diff =
    optionA.order - optionB.order || (column === 'kind' ? labelCollator.compare(optionA.label, optionB.label) : 0);
  return sign * diff;
}

/**
 * 選手を並べ替える（元の配列は変えない）．
 * 同順位は設定のソート順で順に比べ（昇順・降順とも，ここは常に昇順），それも同じなら読みの昇順にする
 *
 * 読みの順は DB の照合順序で決まり，ブラウザの文字列比較とは一致しないことがある．
 * API の並びと同じにするため，ここでは読みを比べ直さず，受け取った順を読みの昇順として使う
 * @param players - 読みの昇順に並んだ選手（API の名前順の結果）
 * @param sortOrder - かるた会の設定のソート順
 */
export function sortPlayers(
  players: PlayerWithGrade[],
  sort: PlayerSort,
  sortOrder: readonly PlayerSortColumn[],
): PlayerWithGrade[] {
  const sorts: PlayerSort[] = [
    sort,
    ...sortOrder.filter((column) => column !== sort.column).map((column) => ({ column, direction: 'asc' as const })),
  ];

  // 読みが同じ選手は同順位なので，同じ番号を振る
  let kanaOrder = 0;
  return players
    .map((player, i) => {
      if (i > 0 && player.name_kana !== players[i - 1].name_kana) kanaOrder += 1;
      const keys: PlayerSortKeys = {
        kanaOrder,
        grade: getPlayerFilterOption(player, 'grade'),
        rank: getPlayerFilterOption(player, 'rank'),
        kind: getPlayerFilterOption(player, 'kind'),
      };
      return { player, keys };
    })
    .sort((a, b) => {
      for (const s of sorts) {
        const diff = comparePlayerColumn(a.keys, b.keys, s);
        if (diff !== 0) return diff;
      }
      return 0;
    })
    .map(({ player }) => player);
}

/** 列の絞り込みと並べ替えを掛けた，表に出す選手を返す（表・CSV 出力・行の選択で同じものを使う） */
export function getVisiblePlayers(
  players: PlayerWithGrade[],
  view: { sort: PlayerSort; sortOrder: readonly PlayerSortColumn[]; filters: PlayerColumnFilters },
): PlayerWithGrade[] {
  return sortPlayers(filterPlayers(players, view.filters), view.sort, view.sortOrder);
}

/** 見出しを押した後の並び順を返す（今の列なら昇順・降順を入れ替え，別の列ならその列の昇順） */
export function nextPlayerSort(current: PlayerSort, column: PlayerSortColumn): PlayerSort {
  const direction = current.column === column && current.direction === 'asc' ? 'desc' : 'asc';
  return { column, direction };
}

/** いずれかの列で絞り込んでいるか */
export function hasPlayerFilters(filters: PlayerColumnFilters): boolean {
  return Object.values(filters).some((selected) => selected.length > 0);
}

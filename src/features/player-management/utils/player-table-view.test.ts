// @vitest-environment node
import { describe, expect, test } from 'vitest';

import type { SortField } from '@/constants/sort';
import { createPlayerWithGrade } from '@/test-utils/fixtures/player';

import type { PlayerWithGrade } from '../hooks/use-players';

import {
  EMPTY_PLAYER_FILTERS,
  filterPlayers,
  getPlayerFilterOption,
  getPlayerFilterOptions,
  hasPlayerFilters,
  nextPlayerSort,
  sortPlayers,
} from './player-table-view';
import type { PlayerColumnFilters, PlayerFilterColumn } from './player-table-view';

/** 仕様: Issue #326（選手一覧の見出しでの並べ替え・絞り込み） */

const DEFAULT_ORDER: SortField[] = ['name', 'rank', 'grade'];
const ADULT = { id: 'g-adult', label: '社会人', sort_order: 1 };
const HIGH_SCHOOL = { id: 'g-high', label: '高校生', sort_order: 2 };

const names = (players: PlayerWithGrade[]) => players.map((p) => p.name);

/** その選手たちの値を選んだ状態の絞り込み条件を作る */
function selecting(column: PlayerFilterColumn, ...players: PlayerWithGrade[]): PlayerColumnFilters {
  return { ...EMPTY_PLAYER_FILTERS, [column]: players.map((p) => getPlayerFilterOption(p, column)) };
}

describe('sortPlayers', () => {
  test('名前は受け取った順を読みの昇順とみなし，降順はその逆にする（読みを比べ直さない）', () => {
    // 文字コードの順とは逆に並べて渡す
    const players = [
      createPlayerWithGrade({ name: '1', name_kana: 'ん' }),
      createPlayerWithGrade({ name: '2', name_kana: 'か' }),
      createPlayerWithGrade({ name: '3', name_kana: 'あ' }),
    ];
    expect(names(sortPlayers(players, { column: 'name', direction: 'asc' }, DEFAULT_ORDER))).toEqual(['1', '2', '3']);
    expect(names(sortPlayers(players, { column: 'name', direction: 'desc' }, DEFAULT_ORDER))).toEqual(['3', '2', '1']);
  });

  test('読みが同じ選手は，名前の昇順・降順とも設定の残りの項目の昇順に並べる', () => {
    const players = [
      createPlayerWithGrade({ name: '同C', name_kana: 'あ', rank: 'C' }),
      createPlayerWithGrade({ name: '同A', name_kana: 'あ', rank: 'A' }),
      createPlayerWithGrade({ name: '後', name_kana: 'い', rank: 'B' }),
    ];
    expect(names(sortPlayers(players, { column: 'name', direction: 'asc' }, DEFAULT_ORDER))).toEqual([
      '同A',
      '同C',
      '後',
    ]);
    expect(names(sortPlayers(players, { column: 'name', direction: 'desc' }, DEFAULT_ORDER))).toEqual([
      '後',
      '同A',
      '同C',
    ]);
  });

  test('設定の 1→2→3 番目の昇順に並べる', () => {
    const players = [
      createPlayerWithGrade({ name: 'B高1', name_kana: 'あ', rank: 'B' }, HIGH_SCHOOL),
      createPlayerWithGrade({ name: 'B高2', name_kana: 'い', rank: 'B' }, HIGH_SCHOOL),
      createPlayerWithGrade({ name: 'B社', name_kana: 'う', rank: 'B' }, ADULT),
      createPlayerWithGrade({ name: 'A高', name_kana: 'え', rank: 'A' }, HIGH_SCHOOL),
    ];
    const sorted = sortPlayers(players, { column: 'rank', direction: 'asc' }, ['rank', 'grade', 'name']);
    expect(names(sorted)).toEqual(['A高', 'B社', 'B高1', 'B高2']);
  });

  test('降順でも，同じ値の中は設定の残りの項目の昇順，それも同じなら読みの昇順にする', () => {
    const players = [
      createPlayerWithGrade({ name: 'A高1', name_kana: 'あ', rank: 'A' }, HIGH_SCHOOL),
      createPlayerWithGrade({ name: 'A高2', name_kana: 'い', rank: 'A' }, HIGH_SCHOOL),
      createPlayerWithGrade({ name: 'B高', name_kana: 'う', rank: 'B' }, HIGH_SCHOOL),
      createPlayerWithGrade({ name: 'B社', name_kana: 'え', rank: 'B' }, ADULT),
    ];
    const sorted = sortPlayers(players, { column: 'rank', direction: 'desc' }, ['grade', 'rank', 'name']);
    expect(names(sorted)).toEqual(['B社', 'B高', 'A高1', 'A高2']);
  });

  test('区分は sort_order の順で，「未設定」は昇順・降順とも最後に置く', () => {
    const players = [
      createPlayerWithGrade({ name: '未', name_kana: 'あ' }),
      createPlayerWithGrade({ name: '高', name_kana: 'い' }, HIGH_SCHOOL),
      createPlayerWithGrade({ name: '社', name_kana: 'う' }, ADULT),
    ];
    expect(names(sortPlayers(players, { column: 'grade', direction: 'asc' }, DEFAULT_ORDER))).toEqual(['社', '高', '未']);
    expect(names(sortPlayers(players, { column: 'grade', direction: 'desc' }, DEFAULT_ORDER))).toEqual([
      '高',
      '社',
      '未',
    ]);
  });

  test('種別の昇順は 正規→所属かるた会名順→会名なしのゲスト，降順はその逆', () => {
    const players = [
      createPlayerWithGrade({ name: '会名なし', name_kana: 'あ', is_guest: true }),
      createPlayerWithGrade({ name: 'さ会', name_kana: 'い', is_guest: true, guest_org_name: 'さくら会' }),
      createPlayerWithGrade({ name: 'あ会', name_kana: 'う', is_guest: true, guest_org_name: 'あやめ会' }),
      createPlayerWithGrade({ name: '正規', name_kana: 'え' }),
    ];
    const asc = ['正規', 'あ会', 'さ会', '会名なし'];
    expect(names(sortPlayers(players, { column: 'kind', direction: 'asc' }, DEFAULT_ORDER))).toEqual(asc);
    expect(names(sortPlayers(players, { column: 'kind', direction: 'desc' }, DEFAULT_ORDER))).toEqual(
      [...asc].reverse(),
    );
  });

  test('元の配列を変えない', () => {
    const players = [createPlayerWithGrade({ name: '1', rank: 'B' }), createPlayerWithGrade({ name: '2', rank: 'A' })];
    const sorted = sortPlayers(players, { column: 'rank', direction: 'asc' }, DEFAULT_ORDER);
    expect(names(sorted)).toEqual(['2', '1']);
    expect(names(players)).toEqual(['1', '2']);
  });
});

describe('nextPlayerSort', () => {
  test('同じ列は昇順→降順→昇順と切り替わり，別の列はその列の昇順になる', () => {
    expect(nextPlayerSort({ column: 'rank', direction: 'asc' }, 'rank')).toEqual({ column: 'rank', direction: 'desc' });
    expect(nextPlayerSort({ column: 'rank', direction: 'desc' }, 'rank')).toEqual({ column: 'rank', direction: 'asc' });
    expect(nextPlayerSort({ column: 'rank', direction: 'asc' }, 'kind')).toEqual({ column: 'kind', direction: 'asc' });
    expect(nextPlayerSort({ column: 'rank', direction: 'desc' }, 'kind')).toEqual({ column: 'kind', direction: 'asc' });
  });
});

describe('filterPlayers', () => {
  const a = createPlayerWithGrade({ name: 'A社', rank: 'A' }, ADULT);
  const b = createPlayerWithGrade({ name: 'B社', rank: 'B' }, ADULT);
  const c = createPlayerWithGrade({ name: 'C高', rank: 'C' }, HIGH_SCHOOL);
  const unset = createPlayerWithGrade({ name: 'A未', rank: 'A' });
  const players = [a, b, c, unset];

  test('未選択なら絞り込まない', () => {
    expect(filterPlayers(players, EMPTY_PLAYER_FILTERS)).toEqual(players);
    expect(hasPlayerFilters(EMPTY_PLAYER_FILTERS)).toBe(false);
  });

  test('同じ列は OR，列をまたぐと AND', () => {
    const byRank = selecting('rank', a, c);
    expect(hasPlayerFilters(byRank)).toBe(true);
    expect(names(filterPlayers(players, byRank))).toEqual(['A社', 'C高', 'A未']);
    expect(names(filterPlayers(players, { ...byRank, grade: selecting('grade', a).grade }))).toEqual(['A社']);
  });

  test('区分の「未設定」で絞り込める', () => {
    expect(names(filterPlayers(players, selecting('grade', unset)))).toEqual(['A未']);
  });

  test('同名でも ID が違う区分は別のものとして絞り込む', () => {
    const other = createPlayerWithGrade({ name: '別の社' }, { ...ADULT, id: 'g-adult-2' });
    expect(names(filterPlayers([a, other], selecting('grade', a)))).toEqual(['A社']);
  });

  test('会名が「正規」「ゲスト」のゲストを，正規・会名なしのゲストと区別する', () => {
    const regular = createPlayerWithGrade({ name: '正規' });
    const guest = createPlayerWithGrade({ name: '会名なし', is_guest: true });
    const orgRegular = createPlayerWithGrade({ name: '会名が正規', is_guest: true, guest_org_name: '正規' });
    const orgGuest = createPlayerWithGrade({ name: '会名がゲスト', is_guest: true, guest_org_name: 'ゲスト' });
    const all = [regular, guest, orgRegular, orgGuest];

    for (const player of all) {
      expect(names(filterPlayers(all, selecting('kind', player)))).toEqual([player.name]);
    }
    expect(getPlayerFilterOptions(all, 'kind', [])).toHaveLength(4);
  });
});

describe('getPlayerFilterOptions', () => {
  const labels = (players: PlayerWithGrade[], column: PlayerFilterColumn, selected = EMPTY_PLAYER_FILTERS) =>
    getPlayerFilterOptions(players, column, selected[column]).map((o) => o.label);

  test('一覧にある値だけを重複なく，区分は sort_order 順（「未設定」は最後），級は A→F で返す', () => {
    const players = [
      createPlayerWithGrade({ rank: 'F' }),
      createPlayerWithGrade({ rank: 'A' }, HIGH_SCHOOL),
      createPlayerWithGrade({ rank: 'C' }, ADULT),
      createPlayerWithGrade({ rank: 'A' }, ADULT),
    ];
    expect(labels(players, 'grade')).toEqual(['社会人', '高校生', '未設定']);
    expect(labels(players, 'rank')).toEqual(['A級', 'C級', 'F級']);
  });

  test('同名でも ID が違う区分は別の選択肢にする', () => {
    const players = [
      createPlayerWithGrade({}, ADULT),
      createPlayerWithGrade({}, { ...ADULT, id: 'g-adult-2', sort_order: 3 }),
    ];
    expect(labels(players, 'grade')).toEqual(['社会人', '社会人']);
  });

  test('一覧から消えた値も，選択中なら並び順どおりの位置に残す', () => {
    const gone = createPlayerWithGrade({ rank: 'B' });
    const players = [createPlayerWithGrade({ rank: 'C' }), createPlayerWithGrade({ rank: 'A' })];
    expect(labels(players, 'rank', selecting('rank', gone))).toEqual(['A級', 'B級', 'C級']);
  });

  test('選択後に区分の名前が変わったら，選択肢を増やさず今の名前で出す', () => {
    const before = createPlayerWithGrade({}, ADULT);
    const after = createPlayerWithGrade({}, { ...ADULT, label: '一般' });
    expect(labels([after], 'grade', selecting('grade', before))).toEqual(['一般']);
  });
});

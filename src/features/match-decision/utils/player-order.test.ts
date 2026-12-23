// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { UNSET_GRADE_LABEL } from '@/constants/player';

import type { MatchPlayer } from './types';
import { groupPlayers, sortPlayers } from './player-order';

function player(name: string, overrides: Partial<MatchPlayer> = {}): MatchPlayer {
  return { id: name, name, name_kana: '', rank: 'C', grade_option_id: null, is_active: true, ...overrides };
}

const names = (list: MatchPlayer[]) => list.map((p) => p.name);
const summary = (groups: ReturnType<typeof groupPlayers>) =>
  groups.map(({ label, players }) => [label, names(players)]);

const yamada = player('山田', { name_kana: 'やまだ', rank: 'A', gradeLabel: '2年', gradeSortOrder: 2 });
const suzuki = player('鈴木', { name_kana: 'すずき', rank: 'C', gradeLabel: '1年', gradeSortOrder: 1 });
const sato = player('佐藤', { name_kana: 'さとう', rank: 'A' });

describe('sortPlayers', () => {
  test.each([
    ['name', ['佐藤', '鈴木', '山田']],
    ['rank', ['山田', '佐藤', '鈴木']],
    ['grade', ['鈴木', '山田', '佐藤']],
  ] as const)('%s で並べ替える（区分の無い選手は最後）', (field, expected) => {
    expect(names(sortPlayers([yamada, suzuki, sato], field))).toEqual(expected);
  });

  test('渡した配列は変えない', () => {
    const list = [yamada, suzuki, sato];
    sortPlayers(list, 'name');
    expect(names(list)).toEqual(['山田', '鈴木', '佐藤']);
  });
});

describe('groupPlayers', () => {
  test('級ごとの見出しにまとめ，見出しの中はよみの順に並べる', () => {
    expect(summary(groupPlayers([yamada, suzuki, sato], 'rank'))).toEqual([
      ['A級', ['佐藤', '山田']],
      ['C級', ['鈴木']],
    ]);
  });

  test('区分ごとの見出しにまとめ，区分の無い選手は最後の見出しに分ける', () => {
    const groups = groupPlayers([sato, yamada, suzuki], 'grade');
    expect(groups.map((g) => names(g.players))).toEqual([['鈴木'], ['山田'], ['佐藤']]);
    expect(groups.map((g) => g.label)).toEqual(['1年', '2年', UNSET_GRADE_LABEL]);
  });

  test('名前順は五十音の行の見出しにまとめる', () => {
    expect(summary(groupPlayers([yamada, suzuki, sato], 'name'))).toEqual([
      ['さ行', ['佐藤', '鈴木']],
      ['や行', ['山田']],
    ]);
  });

  test.each([
    ['おおの', 'あ行'],
    ['がとう', 'か行'],
    ['じんの', 'さ行'],
    ['づか', 'た行'],
    ['にしだ', 'な行'],
    ['ばば', 'は行'],
    ['ぱく', 'は行'],
    ['もり', 'ま行'],
    ['よしだ', 'や行'],
    ['ろくた', 'ら行'],
    ['わだ', 'わ行'],
    ['ヤマダ', 'や行'],
    ['ガトウ', 'か行'],
    ['', 'その他'],
    ['Smith', 'その他'],
  ])('よみ「%s」の見出しは %s（濁点・半濁点・カタカナは区別しない）', (kana, label) => {
    expect(groupPlayers([player('x', { name_kana: kana })], 'name').map((g) => g.label)).toEqual([label]);
  });

  test('選手がいなければ見出しも無い', () => {
    expect(groupPlayers([], 'name')).toEqual([]);
  });
});

import { describe, expect, test } from 'vitest';

import { STATISTICS_VIEW_QUERY as QUERY } from './statistics-view-query';

const parse = (search: string) => QUERY.parse(new URLSearchParams(search));

/** 仕様: 対戦表は view=cross で残し，既定の「成績」は書かない．不正な値は「成績」 */
describe('STATISTICS_VIEW_QUERY', () => {
  test('view=cross は対戦表', () => {
    expect(parse('?view=cross&active=all')).toBe('cross');
  });

  test.each(['', '?view=', '?view=CROSS', '?view=xyz', '?view=toString', '?active=all'])(
    '「%s」は成績',
    (search) => {
      expect(parse(search)).toBe('players');
    },
  );

  test('対戦表だけを書き，成績に戻すと消す．ほかのクエリは残す', () => {
    const search = '?date_from=2026-12-01&active=all';
    expect(QUERY.toSearch('cross')).toBe('?view=cross');
    expect(QUERY.toSearch('cross', search)).toBe(`${search}&view=cross`);
    expect(QUERY.toSearch('players', `${search}&view=cross`)).toBe(search);
    expect(QUERY.toSearch('players', '?view=xyz')).toBe('');
  });

  test('isSame は同じ表示のときだけ true', () => {
    expect(QUERY.isSame('cross', 'cross')).toBe(true);
    expect(QUERY.isSame('cross', 'players')).toBe(false);
  });
});

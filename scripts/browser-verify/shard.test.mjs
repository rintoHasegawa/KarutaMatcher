// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { parseShard, selectShard } from './shard.mjs';

describe('parseShard', () => {
  test('--shard の指定が無ければ null を返す', () => {
    expect(parseShard([])).toBeNull();
    expect(parseShard(['scripts/browser-verify/smoke', '--all', '--dry-run'])).toBeNull();
  });

  test.each([
    ['--shard=1/1', { index: 1, total: 1 }],
    ['--shard=1/2', { index: 1, total: 2 }],
    ['--shard=2/2', { index: 2, total: 2 }],
    ['--shard=10/12', { index: 10, total: 12 }],
  ])('%s を他の引数の中から読む', (spec, expected) => {
    expect(parseShard(['--all', 'dir', spec, '--dry-run'])).toEqual(expected);
  });

  test.each([
    '--shard',
    '--shard=',
    '--shard=1',
    '--shard=1/',
    '--shard=/2',
    '--shard=0/2',
    '--shard=1/0',
    '--shard=3/2',
    '--shard=-1/2',
    '--shard=1.5/2',
    '--shard=01/2',
    '--shard=a/b',
    '--shard=1/2/3',
    '--shard= 1/2',
    '--shard=1/2 ',
  ])('不正な指定 %j は例外にする（全部・一部だけを流さない）', (spec) => {
    expect(() => parseShard(['--all', 'dir', spec])).toThrow('--shard の指定が不正です');
  });

  test('2 回指定したら，同じ値でも例外にする', () => {
    expect(() => parseShard(['--shard=1/2', '--shard=2/2'])).toThrow('1 回だけ');
    expect(() => parseShard(['--shard=1/2', '--shard=1/2'])).toThrow('1 回だけ');
  });
});

describe('selectShard', () => {
  const makeItems = (count) => Array.from({ length: count }, (_, i) => i);
  const split = (items, total) =>
    Array.from({ length: total }, (_, i) => selectShard(items, { index: i + 1, total }));

  test.each([1, 2, 3, 4, 5])(
    '%i 台に分けても，何本あっても漏れ・重複が無く，本数の差は 1 本まで',
    (total) => {
      for (let count = 0; count <= 25; count++) {
        const items = makeItems(count);
        const shards = split(items, total);
        expect(
          shards.flat().sort((a, b) => a - b),
          `${count} 本`,
        ).toEqual(items);
        const sizes = shards.map((shard) => shard.length);
        expect(Math.max(...sizes) - Math.min(...sizes), `${count} 本`).toBeLessThanOrEqual(1);
        // 各台の中では元の順（名前順）を保つ
        for (const shard of shards) expect(shard).toEqual([...shard].sort((a, b) => a - b));
      }
    },
  );

  test('1 → 2 → 2 → 1 と折り返して配る', () => {
    expect(split(['a', 'b', 'c', 'd', 'e', 'f'], 2)).toEqual([
      ['a', 'd', 'e'],
      ['b', 'c', 'f'],
    ]);
  });

  test('元の配列を変えない', () => {
    const items = ['a', 'b', 'c'];
    selectShard(items, { index: 1, total: 2 });
    expect(items).toEqual(['a', 'b', 'c']);
  });
});

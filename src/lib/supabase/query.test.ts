// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import { createFakePostgrestClient } from '@/test-utils/fake-postgrest';

import { fetchAllRows } from './query';

/**
 * 仕様: PostgREST の 1 回の応答の上限（max_rows）がいくつでも，条件に合う行を漏れも重複も無く全件返す．
 * 取得の途中で行が増減しても，ほかの行は重複・欠落しない．途中で失敗したら不完全な結果を返さない．
 */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const makeRows = (ns: number[]) => ns.map((n) => ({ id: id(n), org_id: 'org-A' }));
const range = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

function fetchPlayers(client: ReturnType<typeof createFakePostgrestClient>) {
  return fetchAllRows(() => client.from('players').select('id', { count: 'exact' }).eq('org_id', 'org-A'));
}

describe('fetchAllRows', () => {
  test.each([
    [0, 3, 1],
    [2, 3, 1],
    [3, 3, 1],
    [4, 3, 2],
    [6, 3, 2],
    [7, 3, 3],
    [5, 1, 5],
  ])('%i 件を上限 %i 件で %i 回に分けて全件取得する', async (total, maxRows, requests) => {
    const onResponse = vi.fn();
    // 別の会の行は件数にも結果にも含めない
    const players = [...makeRows(range(total)).reverse(), { id: id(99), org_id: 'org-B' }];

    const { data, error } = await fetchPlayers(createFakePostgrestClient({ tables: { players }, maxRows, onResponse }));

    expect(error).toBeNull();
    expect(data!.map((row) => row.id)).toEqual(range(total).map(id));
    expect(onResponse).toHaveBeenCalledTimes(requests);
  });

  test('途中で読み終えた行が消えても，まだ読んでいない行が欠落しない', async () => {
    const tables = { players: makeRows([1, 2, 3, 4, 5]) };
    const onResponse = vi.fn(() => {
      tables.players = tables.players.filter((row) => row.id !== id(1));
    });

    const { data } = await fetchPlayers(createFakePostgrestClient({ tables, maxRows: 2, onResponse }));

    expect(data!.map((row) => row.id)).toEqual([1, 2, 3, 4, 5].map(id));
  });

  test('途中で読み終えた範囲に行が増えても，同じ行を二重に返さない', async () => {
    const tables = { players: makeRows([2, 3, 4, 5]) };
    const onResponse = vi.fn(() => {
      if (tables.players.length === 4) tables.players.push(...makeRows([1]));
    });

    const { data } = await fetchPlayers(createFakePostgrestClient({ tables, maxRows: 2, onResponse }));

    expect(data!.map((row) => row.id)).toEqual([2, 3, 4, 5].map(id));
  });

  test('途中のページで失敗したら，それまでの行を返さずにエラーを返す', async () => {
    const client = createFakePostgrestClient({
      tables: { players: makeRows([1, 2, 3]) },
      maxRows: 2,
      failOnRequest: 2,
    });

    const { data, error } = await fetchPlayers(client);

    expect(data).toBeNull();
    expect(error).toMatchObject({ message: 'fail' });
  });
});

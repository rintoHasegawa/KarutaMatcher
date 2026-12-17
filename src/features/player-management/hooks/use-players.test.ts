import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { REALTIME_REFRESH_DEBOUNCE_MS } from '@/constants/realtime';
import { emitDbChange } from '@/test-utils/realtime';

vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) => (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));
vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);
const invalidateLastChanges = vi.fn();
vi.mock('@/hooks/use-last-change', () => ({
  invalidateLastChanges: (t: string) => invalidateLastChanges(t),
}));

import { usePlayers } from './use-players';

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function playerQueries() {
  return (fetch as ReturnType<typeof vi.fn>).mock.calls
    .map(([url]) => String(url))
    .filter((url) => url.startsWith('/api/players'))
    .map((url) => Object.fromEntries(new URL(url, 'http://localhost').searchParams));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okRes([{ id: 'p1', name: '山田' }])));
  invalidateLastChanges.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('usePlayers: 他の人の変更の反映（リアルタイム）', () => {
  test.each([['players'], ['grade_options'], ['grade_templates']] as const)(
    '%s が変わると今の条件のまま取り直す',
    async (table) => {
      const { result } = renderHook(() => usePlayers());
      await waitFor(() => expect(result.current.loading).toBe(false));
      act(() => result.current.setActiveFilter('all'));
      await waitFor(() => expect(playerQueries()).toHaveLength(2));

      emitDbChange(table);
      await waitFor(() => expect(playerQueries()).toHaveLength(3));
      expect(playerQueries()[2]).toEqual(playerQueries()[1]);
      expect(playerQueries()[2].active).toBe('all');
    },
  );

  test('取り直しの間も「読み込み中」に切り替えず，今の一覧を出したまま差し替える', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.players).toEqual([{ id: 'p1', name: '山田' }]);

    let release!: (r: Response) => void;
    (fetch as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          release = r;
        }),
    );
    emitDbChange('players');
    await waitFor(() => expect(playerQueries()).toHaveLength(2));
    expect(result.current.loading).toBe(false);
    expect(result.current.players).toEqual([{ id: 'p1', name: '山田' }]);

    await act(async () => release(okRes([{ id: 'p2', name: '佐藤' }])));
    await waitFor(() => expect(result.current.players).toEqual([{ id: 'p2', name: '佐藤' }]));
    expect(result.current.loading).toBe(false);
  });

  test('選手の最終変更（だれが・いつ）のキャッシュも捨てる', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    emitDbChange('players');
    await waitFor(() => expect(invalidateLastChanges).toHaveBeenCalledWith('players'));
  });

  test('一覧に関係しないテーブル（対戦・会の設定）の変更では取り直さない', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    emitDbChange('matches');
    emitDbChange('organizations');
    await wait(REALTIME_REFRESH_DEBOUNCE_MS + 100);
    expect(playerQueries()).toHaveLength(1);
  });

  test('参加・再接続（null）では取り直す', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    emitDbChange(null);
    await waitFor(() => expect(playerQueries()).toHaveLength(2));
  });

  test('refetch（自分の操作の後の取り直し）は従来どおり読み込み中を立てる', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    let release!: (r: Response) => void;
    (fetch as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          release = r;
        }),
    );
    act(() => {
      void result.current.refetch();
    });
    expect(result.current.loading).toBe(true);
    await act(async () => release(okRes([])));
    await waitFor(() => expect(result.current.loading).toBe(false));
  });
});

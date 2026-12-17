import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { PresenceMeta } from '@/contexts/realtime-context';

let members: PresenceMeta[] = [];
let providerPresent = true;
const updatePresence = vi.fn();

vi.mock('@/contexts/realtime-context', () => ({
  useRealtime: () =>
    providerPresent
      ? {
          status: 'connected',
          members,
          updatePresence,
          subscribeDbChanges: () => () => {},
          selfUserId: 'me',
        }
      : null,
}));

import { usePagePresence } from './use-page-presence';

function meta(userId: string, name: string, path: string | null): PresenceMeta {
  return { userId, name, path };
}

beforeEach(() => {
  members = [];
  providerPresent = true;
  updatePresence.mockClear();
});

describe('usePagePresence', () => {
  test('今の画面のパスを在席情報として知らせる', () => {
    renderHook(() => usePagePresence('/o/org1/players'));
    expect(updatePresence).toHaveBeenCalledWith({ path: '/o/org1/players' });
  });

  test('画面を移ると新しいパスを知らせ直す', () => {
    const { rerender } = renderHook(({ path }) => usePagePresence(path), {
      initialProps: { path: '/o/org1/players' },
    });
    rerender({ path: '/o/org1/history' });
    expect(updatePresence).toHaveBeenLastCalledWith({ path: '/o/org1/history' });
  });

  test('同じ画面を開いている自分以外のメンバーを返す（他の画面の人・自分は除く）', () => {
    members = [
      meta('me', '自分', '/p'),
      meta('u1', '山田', '/p'),
      meta('u2', '佐藤', '/other'),
      meta('u3', '鈴木', '/p'),
    ];
    const { result } = renderHook(() => usePagePresence('/p'));
    expect(result.current.map((m) => m.name)).toEqual(['山田', '鈴木']);
  });

  test('同じユーザーが複数のタブで開いていても 1 人にまとめる', () => {
    members = [meta('u1', '山田', '/p'), meta('u1', '山田', '/p'), meta('u1', '山田', '/other')];
    const { result } = renderHook(() => usePagePresence('/p'));
    expect(result.current).toHaveLength(1);
    expect(result.current[0].userId).toBe('u1');
  });

  test('自分の別タブが同じ画面にいても自分は含めない', () => {
    members = [meta('me', '自分', '/p'), meta('me', '自分', '/p')];
    const { result } = renderHook(() => usePagePresence('/p'));
    expect(result.current).toEqual([]);
  });

  test('path が null なら空', () => {
    members = [meta('u1', '山田', null)];
    const { result } = renderHook(() => usePagePresence(null));
    expect(result.current).toEqual([]);
  });

  test('RealtimeProvider の外では空配列（例外にならない）', () => {
    providerPresent = false;
    const { result } = renderHook(() => usePagePresence('/p'));
    expect(result.current).toEqual([]);
    expect(updatePresence).not.toHaveBeenCalled();
  });
});

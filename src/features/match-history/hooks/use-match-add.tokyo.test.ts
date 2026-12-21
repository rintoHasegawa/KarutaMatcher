import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useMatchAdd } from './use-match-add';

// 仕様（Issue #196）: 対戦の追加の初期の日付は利用者のローカル時刻の今日．
// 本ファイルは TZ=Asia/Tokyo 固定（vitest.config.ts の tz-tokyo プロジェクト）で実行される．
vi.mock('@/lib/api/client', async (importOriginal) => ({
  // エラー本文の整形は実物を使う（非 JSON 応答の扱いも含めて検証するため）
  readApiErrorMessage: (await importOriginal<typeof import('@/lib/api/client')>()).readApiErrorMessage,
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

describe('useMatchAdd の初期日付（日本時間の境界）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      const path = String(url);
      if (path.startsWith('/api/matches/next-match-no')) return Promise.resolve(okRes({ matchNo: 5 }));
      return Promise.resolve(okRes([]));
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test.each([
    { label: '日本時間 0:00 直後', utc: '2026-12-15T15:00:01Z', expected: '2026-12-16' },
    { label: '日本時間 8:59', utc: '2026-12-15T23:59:00Z', expected: '2026-12-16' },
    { label: '日本時間 9:00', utc: '2026-12-16T00:00:00Z', expected: '2026-12-16' },
    { label: '日本時間 23:59', utc: '2026-12-15T14:59:00Z', expected: '2026-12-15' },
  ])('$label の初期日付は $expected で，その日の次の試合番号を取得する', async ({ utc, expected }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(utc));

    const { result } = renderHook(() => useMatchAdd());

    expect(result.current.date).toBe(expected);
    await waitFor(() => expect(result.current.matchNo).toBe(5));
    const nextNoUrls = (fetch as ReturnType<typeof vi.fn>).mock.calls
      .map(([u]) => String(u))
      .filter((u) => u.startsWith('/api/matches/next-match-no'));
    expect(nextNoUrls.length).toBeGreaterThan(0);
    for (const u of nextNoUrls) expect(u).toContain(`date=${expected}`);
  });
});

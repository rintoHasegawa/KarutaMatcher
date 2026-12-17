import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { REALTIME_REFRESH_DEBOUNCE_MS } from '@/constants/realtime';
import { emitDbChange } from '@/test-utils/realtime';

vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

import { useAttention } from './use-attention';

const NAMES = { players: {}, gradeOptions: {}, gradeTemplates: {}, users: {} };

let version = 0;
let gate: Promise<void> | null = null;
const fetchMock = vi.fn(async () => {
  if (gate) await gate;
  version += 1;
  return new Response(
    JSON.stringify({ operations: [{ operationId: `v${version}` }], names: NAMES }),
  );
});

beforeEach(() => {
  version = 0;
  gate = null;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useAttention: 他の人の変更の反映（リアルタイム）', () => {
  test('変更の通知で表示を切り替えずに取り直す', async () => {
    const { result } = renderHook(() => useAttention(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data.operations[0].operationId).toBe('v1');

    let release!: () => void;
    gate = new Promise((r) => {
      release = r;
    });
    emitDbChange('players');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(result.current.loading).toBe(false);
    expect(result.current.data.operations[0].operationId).toBe('v1');

    release();
    await waitFor(() => expect(result.current.data.operations[0].operationId).toBe('v2'));
    expect(result.current.loading).toBe(false);
  });

  test('参加・再接続（null）でも取り直す', async () => {
    const { result } = renderHook(() => useAttention(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    emitDbChange(null);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  test('無効（1 つの行の履歴を見ているとき等）なら通知が来ても問い合わせない', async () => {
    const { result } = renderHook(() => useAttention(false));
    await waitFor(() => expect(result.current.loading).toBe(false));
    emitDbChange('players');
    await new Promise((r) => setTimeout(r, REALTIME_REFRESH_DEBOUNCE_MS + 100));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

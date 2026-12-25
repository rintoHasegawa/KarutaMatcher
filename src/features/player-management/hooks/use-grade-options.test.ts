import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { emitDbChange } from '@/test-utils/realtime';

const apiFetch = vi.fn();
vi.mock('@/lib/api/client', () => ({ apiFetch: (path: string) => apiFetch(path) }));
vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

import { useGradeOptions } from './use-grade-options';

const OPTIONS = [{ id: 'g1', template_id: 't1', label: '高1', sort_order: 1 }];

beforeEach(() => {
  apiFetch.mockReset().mockImplementation(async () => Response.json(OPTIONS));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useGradeOptions', () => {
  test('区分の選択肢を取得する', async () => {
    const { result } = renderHook(() => useGradeOptions());
    expect(result.current).toEqual({ gradeOptions: [], loading: true });

    await waitFor(() => expect(result.current).toEqual({ gradeOptions: OPTIONS, loading: false }));
    expect(apiFetch).toHaveBeenCalledWith('/api/grade-options');
    expect(console.error).not.toHaveBeenCalled();
  });

  test.each([
    ['通信エラー', async () => { throw new TypeError('Failed to fetch'); }],
    ['サーバーのエラー（500）', async () => Response.json({ error: 'x' }, { status: 500 })],
    ['読めない本文', async () => new Response('<html>')],
  ])('最初の取得が%sでも，読み込み中を終えてログに残す', async (_label, respond) => {
    apiFetch.mockImplementation(respond);

    const { result } = renderHook(() => useGradeOptions());

    await waitFor(() => expect(result.current).toEqual({ gradeOptions: [], loading: false }));
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  test('ほかの人の変更での取り直しに失敗したら，今の選択肢を残す', async () => {
    const { result } = renderHook(() => useGradeOptions());
    await waitFor(() => expect(result.current.loading).toBe(false));
    apiFetch.mockRejectedValue(new TypeError('Failed to fetch'));

    emitDbChange('grade_options');

    await waitFor(() => expect(console.error).toHaveBeenCalledTimes(1));
    expect(result.current).toEqual({ gradeOptions: OPTIONS, loading: false });
  });
});

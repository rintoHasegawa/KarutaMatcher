import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { AttendanceDay, AttendanceDaySheet } from '@/types/attendance';

import { useAttendanceDay } from './use-attendance-day';

/**
 * 仕様（SPEC_01「対戦決定 > 出欠（調整さん）の反映」/ Issue #208）:
 * - 画面を開いたとき（日付が決まったとき）に POST /api/attendance-sheets/day（refresh: 'auto'）で取り込み直してから返す
 * - 「最新を取り込む」は refresh: 'force'．アプリの出欠表だけの日の「読み直す」は refresh: 'none'（Issue #299）
 * - 失敗したら理由を表示する（前回の内容は残す）
 */

const DATE = '2026-12-18';

function day(overrides: Partial<AttendanceDay> = {}): AttendanceDay {
  return {
    date: DATE,
    slots: [{ choiceId: 'c1', sheetId: 's1', sheetTitle: '12月', label: '12/18(金) 18:00-19:30', timeLabel: '18:00-19:30', answers: { p1: 1 } }],
    sheets: [],
    ...overrides,
  };
}

function sheet(id: string, source?: AttendanceDaySheet['source']): AttendanceDaySheet {
  return { id, title: id, source, fetchedAt: '2026-12-18T09:00:00Z', refreshError: null, unmatchedNames: [], ambiguousNames: [] };
}

function okRes(data: unknown) {
  return { ok: true, status: 200, json: async () => data };
}

function fetchMock() {
  return fetch as ReturnType<typeof vi.fn>;
}

function bodies() {
  return fetchMock().mock.calls.map((c) => {
    expect(String(c[0])).toBe('/api/attendance-sheets/day');
    expect((c[1] as RequestInit).method).toBe('POST');
    return JSON.parse(String((c[1] as RequestInit).body));
  });
}

describe('useAttendanceDay', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('日付が未確定（null）の間は取得しない', () => {
    const { result } = renderHook(() => useAttendanceDay(null));

    expect(fetchMock()).not.toHaveBeenCalled();
    expect(result.current.day).toBeNull();
  });

  test('日付が決まると refresh: auto でその日の出欠を取得する', async () => {
    fetchMock().mockResolvedValue(okRes(day()));
    const { result } = renderHook(() => useAttendanceDay(DATE));

    await waitFor(() => expect(result.current.day).toEqual(day()));
    expect(bodies()).toEqual([{ date: DATE, refresh: 'auto' }]);
    expect(result.current.error).toBeNull();
  });

  test('日付が変わったら新しい日付で取り直す', async () => {
    fetchMock().mockImplementation((_url: string, init: RequestInit) =>
      Promise.resolve(okRes(day({ date: JSON.parse(String(init.body)).date }))),
    );
    const { result, rerender } = renderHook(({ date }) => useAttendanceDay(date), { initialProps: { date: DATE } });
    await waitFor(() => expect(result.current.day?.date).toBe(DATE));

    rerender({ date: '2026-12-19' });

    await waitFor(() => expect(result.current.day?.date).toBe('2026-12-19'));
    expect(bodies().map((b) => b.date)).toEqual([DATE, '2026-12-19']);
  });

  test('取得に失敗したら API のメッセージを error に入れる', async () => {
    fetchMock().mockResolvedValue({ ok: false, status: 403, json: async () => ({ error: '権限がありません' }) });
    const { result } = renderHook(() => useAttendanceDay(DATE));

    await waitFor(() => expect(result.current.error).toBe('権限がありません'));
    expect(result.current.day).toBeNull();
  });

  test('通信エラーなら通信エラーの定型文を error に入れる', async () => {
    fetchMock().mockRejectedValue(new TypeError('network'));
    const { result } = renderHook(() => useAttendanceDay(DATE));

    await waitFor(() => expect(result.current.error).toMatch(/サーバーに接続できませんでした/));
  });

  test('refresh は refresh: force で取り込み直し，結果を返して day を置き換える', async () => {
    const updated = day({ slots: [{ ...day().slots[0], answers: { p1: 3, p2: 1 } }] });
    fetchMock().mockResolvedValueOnce(okRes(day())).mockResolvedValueOnce(okRes(updated));
    const { result } = renderHook(() => useAttendanceDay(DATE));
    await waitFor(() => expect(result.current.day).toEqual(day()));

    let returned: AttendanceDay | null = null;
    await act(async () => {
      returned = await result.current.refresh();
    });

    expect(returned).toEqual(updated);
    expect(result.current.day).toEqual(updated);
    expect(bodies()[1]).toEqual({ date: DATE, refresh: 'force' });
    expect(result.current.refreshing).toBe(false);
  });

  test('refresh に失敗したら null を返し，前回の内容を残して理由を error に入れる', async () => {
    fetchMock()
      .mockResolvedValueOnce(okRes(day()))
      .mockResolvedValueOnce({ ok: false, status: 502, json: async () => ({ error: '調整さんにつながりませんでした' }) });
    const { result } = renderHook(() => useAttendanceDay(DATE));
    await waitFor(() => expect(result.current.day).toEqual(day()));

    let returned: AttendanceDay | null = day();
    await act(async () => {
      returned = await result.current.refresh();
    });

    expect(returned).toBeNull();
    expect(result.current.day).toEqual(day());
    expect(result.current.error).toBe('調整さんにつながりませんでした');
  });

  test('日付が未確定なら refresh は取得せず null を返す', async () => {
    const { result } = renderHook(() => useAttendanceDay(null));

    let returned: AttendanceDay | null = day();
    await act(async () => {
      returned = await result.current.refresh();
    });

    expect(returned).toBeNull();
    expect(fetchMock()).not.toHaveBeenCalled();
  });

  test.each([
    ['調整さんだけ', [sheet('s1', 'chouseisan')], 'force'],
    ['source の省略（調整さん扱い）', [sheet('s1')], 'force'],
    ['アプリだけ', [sheet('s1', 'app'), sheet('s2', 'app')], 'none'],
    ['混在', [sheet('s1', 'app'), sheet('s2', 'chouseisan')], 'force'],
    ['アプリと source の省略の混在', [sheet('s1', 'app'), sheet('s2')], 'force'],
  ])('出欠表が%sの日の refresh', async (_label, sheets, expected) => {
    const updated = day({ sheets, slots: [] });
    fetchMock().mockResolvedValueOnce(okRes(day({ sheets }))).mockResolvedValueOnce(okRes(updated));
    const { result } = renderHook(() => useAttendanceDay(DATE));
    await waitFor(() => expect(result.current.day).not.toBeNull());

    await act(async () => {
      await result.current.refresh();
    });

    expect(bodies()).toEqual([
      { date: DATE, refresh: 'auto' },
      { date: DATE, refresh: expected },
    ]);
    expect(result.current.day).toEqual(updated);
  });

  test.each([
    ['成功', () => okRes(day())],
    ['失敗', () => ({ ok: false, status: 502, json: async () => ({ error: '調整さんにつながりませんでした' }) })],
  ])('refresh の応答（%s）が日付の変更後に届いたら捨て，新しい日の出欠を残す', async (_label, oldRes) => {
    const NEXT = '2026-12-19';
    let releaseOld!: (res: unknown) => void;
    fetchMock()
      .mockResolvedValueOnce(okRes(day()))
      .mockImplementationOnce(() => new Promise((r) => (releaseOld = r)))
      .mockResolvedValueOnce(okRes(day({ date: NEXT })));
    const { result, rerender } = renderHook(({ date }) => useAttendanceDay(date), { initialProps: { date: DATE } });
    await waitFor(() => expect(result.current.day?.date).toBe(DATE));

    let refreshing!: Promise<AttendanceDay | null>;
    act(() => {
      refreshing = result.current.refresh();
    });
    rerender({ date: NEXT });
    await waitFor(() => expect(result.current.day?.date).toBe(NEXT));

    let returned: AttendanceDay | null = day();
    await act(async () => {
      releaseOld(oldRes());
      returned = await refreshing;
    });

    expect(returned).toBeNull();
    expect(result.current.day?.date).toBe(NEXT);
    expect(result.current.error).toBeNull();
    expect(result.current.refreshing).toBe(false);
  });
});

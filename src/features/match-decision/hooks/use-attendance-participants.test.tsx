import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { AttendanceAnswer } from '@/constants/attendance';
import { createMatchDraftServer, draftOf, draftPair, draftPlayer, jsonRes, MatchDraftTestProvider, pid } from '@/test-utils/match-draft';
import type { AttendanceDay, AttendanceDaySlot } from '@/types/attendance';
import { localToday } from '@/utils/local-date';

import { useMatchDraft } from '../contexts/match-draft-context';

import { useAttendanceParticipants } from './use-attendance-participants';

/**
 * 仕様（SPEC_01「出欠（調整さん）の反映」）: 時間帯を選ぶと ○ の人で参加者を置き換える（△・×・未回答は選ばない）．
 * 「使わない」は参加者を変えない．ペアが消えるときだけ確認する
 */
const [P1, P2, P3, P4, P5] = [1, 2, 3, 4, 5].map(pid);
const DELETED = pid(99);
const C1 = pid(101);
const C2 = pid(102);

function slot(choiceId: string, answers: Record<string, AttendanceAnswer>): AttendanceDaySlot {
  return { choiceId, sheetId: pid(301), sheetTitle: '12月', label: choiceId, timeLabel: null, answers };
}
const dayOf = (slots: AttendanceDaySlot[], date = localToday()): AttendanceDay => ({ date, slots, sheets: [] });

const SLOT1 = slot(C1, { [P1]: 1, [P2]: 1, [P3]: 2, [P4]: 3, [P5]: 0, [DELETED]: 1 });
const SLOT2 = slot(C2, { [P3]: 1, [P4]: 1 });

let server: ReturnType<typeof createMatchDraftServer>;
/** 出欠の API の応答（取り込みのたびに読む） */
let day: () => Response | Promise<Response>;

function stubServer(draft = draftOf({ participantIds: [P3, P4] }), initial = dayOf([SLOT1, SLOT2])) {
  server = createMatchDraftServer({ players: [1, 2, 3, 4, 5].map((n) => draftPlayer(n)), draft });
  day = () => jsonRes(initial);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) =>
      url === '/api/attendance-sheets/day' ? day() : server.handle(url, init),
    ),
  );
}
const dayRequests = () => vi.mocked(fetch).mock.calls.filter(([u]) => u === '/api/attendance-sheets/day');

async function setup(...args: Parameters<typeof stubServer>) {
  stubServer(...args);
  const { result } = renderHook(() => ({ attendance: useAttendanceParticipants(true), draft: useMatchDraft() }), {
    wrapper: MatchDraftTestProvider,
  });
  await waitFor(() => expect(result.current.draft.state).not.toBeNull());
  await waitFor(() => expect(dayRequests()).not.toEqual([]));
  await act(async () => {});
  const participants = () => [...(result.current.draft.state?.selectedIds ?? [])];
  return { result, participants };
}

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('時間帯の選択', () => {
  test('○ の人だけで参加者を置き換える（選手一覧にいない人は選ばない）．印は全員の回答で付ける', async () => {
    const { result, participants } = await setup();
    expect(result.current.attendance).toMatchObject({ selectedChoiceId: null, marks: undefined });

    act(() => result.current.attendance.selectSlot(SLOT1));

    expect(participants()).toEqual([P1, P2]);
    expect(result.current.attendance.selectedChoiceId).toBe(C1);
    expect(result.current.attendance.marks?.get(P3)).toBe(2);
    await waitFor(() => expect(server.draft()).toMatchObject({ attendanceChoiceId: C1, participantIds: [P1, P2] }));
  });

  test('「使わない」は参加者・ペアを変えず，確認も出さない', async () => {
    const draft = draftOf({ participantIds: [P1, P2], pairs: [draftPair(P1, P2)], attendanceChoiceId: C1 });
    const { result, participants } = await setup(draft);
    act(() => result.current.attendance.selectSlot(null));

    expect(result.current.attendance.slotConfirm.open).toBe(false);
    expect(result.current.attendance).toMatchObject({ selectedChoiceId: null, marks: undefined });
    expect(participants()).toEqual([P1, P2]);
    expect(result.current.draft.state?.decidedPairs).toHaveLength(1);
    await waitFor(() => expect(result.current.draft.hasPending).toBe(false));
  });

  test('ペアが消えるなら確認し，キャンセルでは時間帯も参加者も変えない．確定で置き換える', async () => {
    const { result, participants } = await setup(draftOf({ participantIds: [P3, P4], pairs: [draftPair(P3, P4)] }));
    act(() => result.current.attendance.selectSlot(SLOT1));
    expect(result.current.attendance.slotConfirm).toMatchObject({ open: true, lostPairCount: 1 });
    expect(participants()).toEqual([P3, P4]);

    act(() => result.current.attendance.slotConfirm.onCancel());
    expect(result.current.attendance.selectedChoiceId).toBeNull();
    expect(participants()).toEqual([P3, P4]);
    expect(server.puts).toEqual([]);

    act(() => result.current.attendance.selectSlot(SLOT1));
    act(() => result.current.attendance.slotConfirm.onConfirm());
    expect(result.current.attendance.selectedChoiceId).toBe(C1);
    expect(participants()).toEqual([P1, P2]);
    await waitFor(() => expect(result.current.draft.hasPending).toBe(false));
  });

  test('ペアの 2 人とも残るなら，確認せずに置き換える', async () => {
    const { result, participants } = await setup(
      draftOf({ participantIds: [P1, P2, P3], pairs: [draftPair(P1, P2)] }),
    );
    act(() => result.current.attendance.selectSlot(SLOT1));
    expect(result.current.attendance.slotConfirm.open).toBe(false);
    expect(participants()).toEqual([P1, P2]);
    expect(result.current.draft.state?.decidedPairs).toHaveLength(1);
    await waitFor(() => expect(result.current.draft.hasPending).toBe(false));
  });
});

describe('取り込み直し', () => {
  const chosen = draftOf({ participantIds: [P1, P2], pairs: [draftPair(P1, P2)], attendanceChoiceId: C1 });

  test('選んでいる時間帯の最新の ○ で選び直す', async () => {
    const { result, participants } = await setup(chosen);
    day = () => jsonRes(dayOf([slot(C1, { [P1]: 1, [P2]: 1, [P5]: 1 }), SLOT2]));
    await act(() => result.current.attendance.refresh());
    expect(participants()).toEqual([P1, P2, P5]);
    expect(result.current.attendance.refreshConfirm.open).toBe(false);
  });

  test('ペアが消えるなら確認し，キャンセルで参加者を変えない', async () => {
    const { result, participants } = await setup(chosen);
    day = () => jsonRes(dayOf([slot(C1, { [P1]: 1, [P2]: 3 })]));
    await act(() => result.current.attendance.refresh());
    expect(result.current.attendance.refreshConfirm).toMatchObject({ open: true, lostPairCount: 1 });
    expect(result.current.attendance.slotConfirm.open).toBe(false);

    act(() => result.current.attendance.refreshConfirm.onCancel());
    expect(participants()).toEqual([P1, P2]);
    expect(server.puts).toEqual([]);
  });

  test('時間帯を選んでいなければ参加者を変えない', async () => {
    const { result, participants } = await setup();
    await act(() => result.current.attendance.refresh());
    expect(participants()).toEqual([P3, P4]);
    expect(server.puts).toEqual([]);
  });

  test('待っている間に時間帯が替わっていたら，替わった後の時間帯で選び直す', async () => {
    const { result, participants } = await setup(draftOf({ participantIds: [P1, P2], attendanceChoiceId: C1 }));
    let release: (res: Response) => void = () => {};
    day = () => new Promise((resolve) => (release = resolve));
    let refreshing: Promise<void>;
    act(() => {
      refreshing = result.current.attendance.refresh();
    });
    act(() => result.current.attendance.selectSlot(SLOT2));
    await act(async () => {
      release(jsonRes(dayOf([SLOT1, slot(C2, { [P4]: 1, [P5]: 1 })])));
      await refreshing;
    });
    expect(result.current.attendance.selectedChoiceId).toBe(C2);
    expect(participants()).toEqual([P4, P5]);
  });

  test('失敗したら理由を出し，参加者を変えない', async () => {
    const { result, participants } = await setup(chosen);
    day = () => jsonRes({ error: '取り込めませんでした' }, 500);
    await act(() => result.current.attendance.refresh());
    expect(result.current.attendance.error).toBe('取り込めませんでした');
    expect(participants()).toEqual([P1, P2]);
  });
});

// Issue #340: 別の画面へ移るロール（viewer）では出欠を取得しない
test('enabled が false の間は出欠を取得せず，true になったら取得する', async () => {
  stubServer();
  const { result, rerender } = renderHook(
    ({ enabled }) => ({ attendance: useAttendanceParticipants(enabled), draft: useMatchDraft() }),
    { wrapper: MatchDraftTestProvider, initialProps: { enabled: false } },
  );
  await waitFor(() => expect(result.current.draft.state).not.toBeNull());
  await act(async () => {});
  expect(dayRequests()).toEqual([]);
  expect(result.current.attendance).toMatchObject({ day: null, error: null });

  rerender({ enabled: true });
  await waitFor(() => expect(result.current.attendance.day?.slots).toHaveLength(2));
  expect(dayRequests()).toHaveLength(1);
});

test('別の日の出欠は使わない', async () => {
  const { result } = await setup(draftOf({ attendanceChoiceId: C1 }), dayOf([SLOT1], '2020-01-01'));
  expect(result.current.attendance).toMatchObject({ day: null, selectedChoiceId: null, marks: undefined });
});

test('「選手として登録」から戻ると，新しく ○ に当たった人だけ加え，手で外した ○ の人は戻さない', async () => {
  const before = slot(C1, { [P1]: 1, [P2]: 1 });
  // P2 は手で外してある
  const first = await setup(draftOf({ participantIds: [P1], attendanceChoiceId: C1 }), dayOf([before]));
  first.result.current.attendance.prepareRegisterPlayer();

  const back = await setup(
    draftOf({ participantIds: [P1], attendanceChoiceId: C1 }),
    dayOf([slot(C1, { [P1]: 1, [P2]: 1, [P4]: 2, [P5]: 1 })]),
  );
  await waitFor(() => expect(back.participants()).toEqual([P1, P5]));
});

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';
import type { AttendanceDay } from '@/types/attendance';
import { localToday } from '@/utils/local-date';

const replace = vi.fn();
const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
}));

import MatchesPage from './page';

/**
 * 仕様（SPEC_01「対戦決定 > 画面 1 > 出欠（調整さん）の反映」/ Issue #208）:
 * - 今日の日付の候補を含む出欠表があれば，「参加者を選択」の上に時間帯の選択欄を出す
 * - 時間帯を選ぶと ○ の選手だけを参加者に選んだ状態にする（それまでの選択は置き換える）．
 *   △ は印を付けるだけで選ばない．× と未回答は選ばない．「使わない」は選択を変えない
 * - 時間帯を選んでいるときに「最新を取り込む」を押すと，取り込んだ回答で選び直す
 * - 選んだ時間帯は sessionStorage（selectedAttendanceChoiceId）に保存し，戻ったときに表示を保つ（参加者の選択は選び直さない）
 */

const TODAY = localToday();

function apiPlayer(id: string, name: string, kana: string) {
  return {
    id,
    org_id: 'test-org-id',
    name,
    name_kana: kana,
    grade_option_id: null,
    rank: 'C',
    is_guest: false,
    is_active: true,
    guest_org_name: null,
    deleted_at: null,
    grade_options: { label: '一般', sort_order: 1 },
  };
}

const PLAYERS = [
  apiPlayer('p1', 'あ選手', 'あせんしゅ'),
  apiPlayer('p2', 'い選手', 'いせんしゅ'),
  apiPlayer('p3', 'う選手', 'うせんしゅ'),
  apiPlayer('p4', 'え選手', 'えせんしゅ'),
  apiPlayer('p5', 'お選手', 'おせんしゅ'),
];

function attendanceDay(overrides: Partial<AttendanceDay> = {}): AttendanceDay {
  return {
    date: TODAY,
    slots: [
      {
        choiceId: 'c1',
        sheetId: 's1',
        sheetTitle: '12月練習日程',
        label: '18:00-19:30',
        timeLabel: '18:00-19:30',
        // p1・p2 は ○，p3 は △，p4 は ×，p5 は未回答．gone は選手一覧にいない（削除済み等）
        answers: { p1: 1, p2: 1, p3: 2, p4: 3, p5: 0, gone: 1 },
      },
      {
        choiceId: 'c2',
        sheetId: 's1',
        sheetTitle: '12月練習日程',
        label: '19:30-21:00',
        timeLabel: '19:30-21:00',
        answers: { p4: 1, p5: 1, p1: 2 },
      },
    ],
    sheets: [
      { id: 's1', title: '12月練習日程', fetchedAt: '2026-12-18T09:00:00Z', refreshError: null, unmatchedNames: [], ambiguousNames: [] },
    ],
    ...overrides,
  };
}

function okRes(data: unknown) {
  return { ok: true, status: 200, json: async () => data };
}

/** /api/attendance-sheets/day は呼ばれた順に responses を返す（最後のものを繰り返す） */
function setupFetch(dayResponses: unknown[] = [okRes(attendanceDay())]) {
  let dayCalls = 0;
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string) => {
    const path = String(url);
    if (path === '/api/attendance-sheets/day') {
      const res = dayResponses[Math.min(dayCalls, dayResponses.length - 1)];
      dayCalls += 1;
      return Promise.resolve(res);
    }
    if (path.startsWith('/api/matches/next-match-no')) return Promise.resolve(okRes({ matchNo: 1 }));
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(PLAYERS));
    if (path.startsWith('/api/sort-settings')) return Promise.resolve(okRes({ sortOrder: ['name'] }));
    return Promise.resolve(okRes([]));
  });
  return fetchMock;
}

function slotSelect() {
  return screen.getByRole('combobox', { name: /出欠.*時間帯/ });
}

/** 参加パネルの選手名（「参加（n）」の見出しの後に並ぶ選択済みの選手） */
function selectedNames(): string[] {
  const heading = screen.getByText(/^参加（\d+）$/);
  const panel = heading.parentElement?.parentElement;
  if (!panel) throw new Error('参加パネルが見つかりません');
  return within(panel)
    .queryAllByRole('button')
    .map((b) => b.textContent ?? '')
    .filter((t) => t.includes('選手'))
    .map((t) => t.match(/[あいうえお]選手/)?.[0] ?? t)
    .sort();
}

async function renderPage() {
  renderWithAuth(<MatchesPage />);
  await screen.findByText('あ選手');
  await screen.findByRole('combobox', { name: /出欠.*時間帯/ });
}

describe('MatchesPage: 出欠（調整さん）の時間帯', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
    push.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  test('開いたときに今日の日付で refresh: auto の取り込みを要求する', async () => {
    const fetchMock = setupFetch();
    await renderPage();

    const call = fetchMock.mock.calls.find((c) => String(c[0]) === '/api/attendance-sheets/day');
    expect(JSON.parse(String((call?.[1] as RequestInit).body))).toEqual({ date: TODAY, refresh: 'auto' });
  });

  test('その日の候補が無ければ時間帯の選択欄を出さない', async () => {
    setupFetch([okRes(attendanceDay({ slots: [], sheets: [] }))]);
    renderWithAuth(<MatchesPage />);
    await screen.findByText('あ選手');
    await waitFor(() =>
      expect((fetch as ReturnType<typeof vi.fn>).mock.calls.some((c) => String(c[0]) === '/api/attendance-sheets/day')).toBe(true),
    );

    expect(screen.queryByRole('combobox', { name: /出欠.*時間帯/ })).not.toBeInTheDocument();
  });

  test('出欠の取得に失敗しても参加者選択は使え，理由を表示する', async () => {
    setupFetch([{ ok: false, status: 500, json: async () => ({ error: '出欠表の取得に失敗しました' }) }]);
    renderWithAuth(<MatchesPage />);
    await screen.findByText('あ選手');

    expect(await screen.findByText('出欠表の取得に失敗しました')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /出欠.*時間帯/ })).not.toBeInTheDocument();
  });

  test('時間帯を選ぶと ○ の選手だけを選ぶ（△・×・未回答・選手一覧にいない選手は選ばない）', async () => {
    setupFetch();
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), 'c1');

    expect(screen.getByText('参加（2）')).toBeInTheDocument();
    expect(selectedNames()).toEqual(['あ選手', 'い選手']);
  });

  test('それまでの選択は置き換える（手で選んでいた選手も外れる）', async () => {
    setupFetch();
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByText('お選手'));
    await user.click(screen.getByText('う選手'));
    expect(screen.getByText('参加（2）')).toBeInTheDocument();

    await user.selectOptions(slotSelect(), 'c1');

    expect(selectedNames()).toEqual(['あ選手', 'い選手']);
  });

  test('別の時間帯に切り替えると，その時間帯の ○ の選手に置き換える', async () => {
    setupFetch();
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), 'c1');
    await user.selectOptions(slotSelect(), 'c2');

    expect(selectedNames()).toEqual(['え選手', 'お選手']);
  });

  test('「使わない」を選んでも参加者の選択は変えない', async () => {
    setupFetch();
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), 'c1');
    await user.click(screen.getByText('お選手'));
    expect(screen.getByText('参加（3）')).toBeInTheDocument();

    await user.selectOptions(slotSelect(), '');

    expect(slotSelect()).toHaveValue('');
    expect(selectedNames()).toEqual(['あ選手', 'い選手', 'お選手']);
  });

  test('時間帯を選ぶと ○・△ の印が付く（△ の選手は未参加のまま）', async () => {
    setupFetch();
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), 'c1');

    const maybeRow = screen.getByText('う選手').closest('button');
    expect(maybeRow).toHaveTextContent('△');
    expect(screen.getByText('未参加（3）')).toBeInTheDocument();
  });

  test('時間帯を選んでいるときに「最新を取り込む」を押すと，取り込んだ回答で選び直す', async () => {
    const updated = attendanceDay();
    updated.slots[0] = { ...updated.slots[0], answers: { p1: 3, p3: 1, p4: 1 } };
    const fetchMock = setupFetch([okRes(attendanceDay()), okRes(updated)]);
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), 'c1');
    expect(selectedNames()).toEqual(['あ選手', 'い選手']);

    await user.click(screen.getByRole('button', { name: '最新を取り込む' }));

    await waitFor(() => expect(selectedNames()).toEqual(['う選手', 'え選手']));
    const dayBodies = fetchMock.mock.calls
      .filter((c) => String(c[0]) === '/api/attendance-sheets/day')
      .map((c) => JSON.parse(String((c[1] as RequestInit).body)));
    expect(dayBodies.at(-1)).toEqual({ date: TODAY, refresh: 'force' });
  });

  test('時間帯を選んでいないときの「最新を取り込む」は選択を変えない', async () => {
    setupFetch();
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByText('お選手'));
    await user.click(screen.getByRole('button', { name: '最新を取り込む' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '最新を取り込む' })).toBeEnabled());
    expect(selectedNames()).toEqual(['お選手']);
  });

  test('対戦決めに進むと，選んだ時間帯を sessionStorage に保存する', async () => {
    setupFetch();
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), 'c1');
    await user.click(screen.getByRole('button', { name: '対戦決めに進む' }));

    expect(sessionStorage.getItem('selectedAttendanceChoiceId')).toBe('c1');
    expect(new Set(JSON.parse(sessionStorage.getItem('selectedParticipantIds') ?? '[]'))).toEqual(new Set(['p1', 'p2']));
    expect(push).toHaveBeenCalledWith('/o/test-org-id/matches/decide');
  });

  test('対戦決定画面から戻ったときは時間帯の表示を保ち，参加者の選択は選び直さない', async () => {
    // 行く前に c1 を選び，その後 手で p2 を外して p5 を加えていた
    sessionStorage.setItem('selectedAttendanceChoiceId', 'c1');
    sessionStorage.setItem('selectedParticipantIds', JSON.stringify(['p1', 'p5']));
    setupFetch();
    await renderPage();

    await waitFor(() => expect(slotSelect()).toHaveValue('c1'));
    expect(selectedNames()).toEqual(['あ選手', 'お選手']);
  });
});

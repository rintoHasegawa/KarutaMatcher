import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';
import { createMatchDraftServer, draftOf, draftPair, draftPlayer, jsonRes, pid } from '@/test-utils/match-draft';
import type { AttendanceDay } from '@/types/attendance';
import { localToday } from '@/utils/local-date';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

import MatchesLayout from './layout';
import MatchesPage from './page';

/**
 * 仕様（SPEC_01「対戦決定 > 画面 1 > 出欠（調整さん）の反映」/ Issue #208）:
 * - 今日の日付の候補を含む出欠表があれば，参加者欄の上に時間帯の選択欄を出す
 * - 時間帯を選ぶと ○ の選手だけを参加者に選んだ状態にする（それまでの選択は置き換える）．
 *   △ は印を付けるだけで選ばない．× と未回答は選ばない．「使わない」は選択を変えない
 * - 時間帯を選んでいるときに「最新を取り込む」を押すと，取り込んだ回答で選び直す
 * - 選んだ時間帯は参加者の選択と一緒に下書きに保存し，開き直したときに表示を保つ（参加者の選択は選び直さない）
 * - 決めかけのペアが 1 組以上消えるときだけ，組数を示して確認する．キャンセルなら何も変えない
 */

const TODAY = localToday();

const [P1, P2, P3, P4, P5] = [1, 2, 3, 4, 5].map(pid);
const [C1, C2] = [101, 102].map(pid);

const PLAYERS = ['あ', 'い', 'う', 'え', 'お'].map((c, i) =>
  draftPlayer(i + 1, { name: `${c}選手`, name_kana: `${c}せんしゅ` }),
);

function attendanceDay(overrides: Partial<AttendanceDay> = {}): AttendanceDay {
  return {
    date: TODAY,
    slots: [
      {
        choiceId: C1,
        sheetId: 's1',
        sheetTitle: '12月練習日程',
        label: '18:00-19:30',
        timeLabel: '18:00-19:30',
        // p1・p2 は ○，p3 は △，p4 は ×，p5 は未回答．pid(99) は選手一覧にいない（削除済み等）
        answers: { [P1]: 1, [P2]: 1, [P3]: 2, [P4]: 3, [P5]: 0, [pid(99)]: 1 },
      },
      {
        choiceId: C2,
        sheetId: 's1',
        sheetTitle: '12月練習日程',
        label: '19:30-21:00',
        timeLabel: '19:30-21:00',
        answers: { [P4]: 1, [P5]: 1, [P1]: 2 },
      },
    ],
    sheets: [
      { id: 's1', title: '12月練習日程', fetchedAt: '2026-12-18T09:00:00Z', refreshError: null, unmatchedNames: [], ambiguousNames: [] },
    ],
    ...overrides,
  };
}

/** /api/attendance-sheets/day は呼ばれた順に days を返す（最後のものを繰り返す） */
function setupServer(days: Response[] = [jsonRes(attendanceDay())], draft = draftOf()) {
  let dayCalls = 0;
  const server = createMatchDraftServer({ players: PLAYERS, draft });
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const path = String(url);
    if (path === '/api/attendance-sheets/day') return days[Math.min(dayCalls++, days.length - 1)].clone();
    if (path.startsWith('/api/matches/next-match-no')) return jsonRes({ matchNo: 1 });
    if (path.startsWith('/api/sort-settings')) return jsonRes({ sortOrder: ['name'] });
    return server.handle(url, init) ?? jsonRes([]);
  });
  return server;
}

function slotSelect() {
  return screen.getByRole('combobox', { name: /出欠.*時間帯/ });
}

/** 参加者の選手名（ペア・休みに入っていない参加者は，未対戦のカードに「参加から外す」が付く） */
function selectedNames(): string[] {
  return screen
    .queryAllByRole('button', { name: /を参加から外す$/ })
    .map((b) => b.getAttribute('aria-label')!.replace('を参加から外す', ''))
    .sort();
}

const participantHeading = (count: number) => screen.getByRole('heading', { name: `参加者（${count}名）` });

/** 検索で参加者を 1 人加える */
async function addParticipant(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.type(screen.getByRole('combobox', { name: '参加者を検索して追加' }), `${name}{Enter}`);
}

function renderMatches() {
  renderWithAuth(
    <MatchesLayout>
      <MatchesPage />
    </MatchesLayout>,
  );
}

async function renderPage() {
  renderMatches();
  await screen.findByRole('heading', { name: /^参加者（/ });
  await screen.findByRole('combobox', { name: /出欠.*時間帯/ });
}

describe('MatchesPage: 出欠（調整さん）の時間帯', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  test('開いたときに今日の日付で refresh: auto の取り込みを要求する', async () => {
    setupServer();
    await renderPage();

    const call = vi.mocked(fetch).mock.calls.find((c) => String(c[0]) === '/api/attendance-sheets/day');
    expect(JSON.parse(String((call?.[1] as RequestInit).body))).toEqual({ date: TODAY, refresh: 'auto' });
  });

  test('その日の候補が無ければ時間帯の選択欄を出さない', async () => {
    setupServer([jsonRes(attendanceDay({ slots: [], sheets: [] }))]);
    renderMatches();
    await screen.findByRole('heading', { name: /^参加者（/ });
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some((c) => String(c[0]) === '/api/attendance-sheets/day')).toBe(true),
    );

    expect(screen.queryByRole('combobox', { name: /出欠.*時間帯/ })).not.toBeInTheDocument();
  });

  test('出欠の取得に失敗しても参加者は選べ，理由を表示する', async () => {
    setupServer([jsonRes({ error: '出欠表の取得に失敗しました' }, 500)]);
    renderMatches();
    await screen.findByRole('heading', { name: /^参加者（/ });

    expect(await screen.findByText('出欠表の取得に失敗しました')).toBeInTheDocument();
    await addParticipant(userEvent.setup(), 'あ選手');
    expect(selectedNames()).toEqual(['あ選手']);
    expect(screen.queryByRole('combobox', { name: /出欠.*時間帯/ })).not.toBeInTheDocument();
  });

  test('時間帯を選ぶと ○ の選手だけを選ぶ（△・×・未回答・選手一覧にいない選手は選ばない）', async () => {
    setupServer();
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), C1);

    expect(participantHeading(2)).toBeInTheDocument();
    expect(selectedNames()).toEqual(['あ選手', 'い選手']);
  });

  test('それまでの選択は置き換える（手で選んでいた選手も外れる）', async () => {
    setupServer();
    const user = userEvent.setup();
    await renderPage();

    await addParticipant(user, 'お選手');
    await addParticipant(user, 'う選手');
    expect(participantHeading(2)).toBeInTheDocument();

    await user.selectOptions(slotSelect(), C1);

    expect(selectedNames()).toEqual(['あ選手', 'い選手']);
  });

  test('別の時間帯に切り替えると，その時間帯の ○ の選手に置き換える', async () => {
    setupServer();
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), C1);
    await user.selectOptions(slotSelect(), C2);

    expect(selectedNames()).toEqual(['え選手', 'お選手']);
  });

  test('「使わない」を選んでも参加者の選択は変えない', async () => {
    setupServer();
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), C1);
    await addParticipant(user, 'お選手');
    expect(participantHeading(3)).toBeInTheDocument();

    await user.selectOptions(slotSelect(), '');

    expect(slotSelect()).toHaveValue('');
    expect(selectedNames()).toEqual(['あ選手', 'い選手', 'お選手']);
  });

  test('時間帯を選ぶと，参加者の一覧に ○・△ の印が付く（△ の選手は未参加のまま）', async () => {
    setupServer();
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), C1);

    await user.click(screen.getByRole('button', { name: '一覧から選ぶ' }));
    const list = within(screen.getByRole('dialog', { name: '参加者を一覧から選ぶ' }));
    const yes = list.getByRole('button', { name: /あ選手/ });
    expect(yes).toHaveTextContent('○');
    expect(yes).toHaveAttribute('aria-pressed', 'true');
    const maybe = list.getByRole('button', { name: /う選手/ });
    expect(maybe).toHaveTextContent('△');
    expect(maybe).toHaveAttribute('aria-pressed', 'false');
    // × の選手には印を付けない
    expect(list.getByRole('button', { name: /え選手/ })).not.toHaveTextContent(/[○△×]/);
  });

  test('時間帯を選んでいるときに「最新を取り込む」を押すと，取り込んだ回答で選び直す', async () => {
    const updated = attendanceDay();
    updated.slots[0] = { ...updated.slots[0], answers: { [P1]: 3, [P3]: 1, [P4]: 1 } };
    setupServer([jsonRes(attendanceDay()), jsonRes(updated)]);
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), C1);
    expect(selectedNames()).toEqual(['あ選手', 'い選手']);

    await user.click(screen.getByRole('button', { name: '最新を取り込む' }));

    await waitFor(() => expect(selectedNames()).toEqual(['う選手', 'え選手']));
    const dayBodies = vi.mocked(fetch).mock.calls
      .filter((c) => String(c[0]) === '/api/attendance-sheets/day')
      .map((c) => JSON.parse(String((c[1] as RequestInit).body)));
    expect(dayBodies.at(-1)).toEqual({ date: TODAY, refresh: 'force' });
  });

  test('「最新を取り込む」の応答を待つ間に「使わない」にしたら，元の時間帯に戻さない', async () => {
    setupServer();
    const user = userEvent.setup();
    await renderPage();
    await user.selectOptions(slotSelect(), C1);

    let respond = () => {};
    const handle = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url) === '/api/attendance-sheets/day') await new Promise<void>((resolve) => (respond = resolve));
      return handle(url, init);
    });
    await user.click(screen.getByRole('button', { name: '最新を取り込む' }));
    await user.selectOptions(slotSelect(), '');
    await addParticipant(user, 'お選手');
    const before = selectedNames();

    respond();
    await waitFor(() => expect(screen.getByRole('button', { name: '最新を取り込む' })).toBeEnabled());
    expect(slotSelect()).toHaveValue('');
    expect(selectedNames()).toEqual(before);
  });

  test('時間帯を選んでいないときの「最新を取り込む」は選択を変えない', async () => {
    setupServer();
    const user = userEvent.setup();
    await renderPage();

    await addParticipant(user, 'お選手');
    await user.click(screen.getByRole('button', { name: '最新を取り込む' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '最新を取り込む' })).toBeEnabled());
    expect(selectedNames()).toEqual(['お選手']);
  });

  test('選んだ時間帯と参加者は 1 回の書き込みで下書きに保存される', async () => {
    const server = setupServer();
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(slotSelect(), C1);

    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.draft()).toMatchObject({ attendanceChoiceId: C1, participantIds: [P1, P2] });
  });

  test('開き直したときは時間帯の表示を保ち，参加者の選択は選び直さない', async () => {
    // C1 を選び，その後 手で P2 を外して P5 を加えていた
    const server = setupServer(undefined, draftOf({ attendanceChoiceId: C1, participantIds: [P1, P5] }));
    await renderPage();

    await waitFor(() => expect(slotSelect()).toHaveValue(C1));
    expect(selectedNames()).toEqual(['あ選手', 'お選手']);
    expect(server.puts).toEqual([]);
  });

  test('選手登録から戻ると，登録で新しく当たった ○ の選手だけを下書きの参加者に加える', async () => {
    // P1 は行く前から当たっていて手で外していた．P2 が登録で新しく当たった
    sessionStorage.setItem('attendanceRegisterKnownPlayerIds', JSON.stringify([P1, P3, P4, P5]));
    const server = setupServer(undefined, draftOf({ attendanceChoiceId: C1, participantIds: [P5] }));
    await renderPage();

    await waitFor(() => expect(selectedNames()).toEqual(['い選手', 'お選手']));
    await waitFor(() => expect(server.draft().participantIds).toEqual([P5, P2]));
  });

  describe('決めかけのペアが消えるとき', () => {
    const confirmDialog = () => screen.getByRole('dialog');

    /** い選手（C1 で ○）と う選手（C1 で △）のペアが決まっている */
    const PAIRED = draftOf({ participantIds: [P2, P3], pairs: [draftPair(P2, P3)] });

    test('時間帯を選ぶと組数を示して確認し，キャンセルなら時間帯・参加者・ペアを変えない', async () => {
      const server = setupServer(undefined, PAIRED);
      const user = userEvent.setup();
      await renderPage();

      await user.selectOptions(slotSelect(), C1);

      expect(confirmDialog()).toHaveTextContent('1 組');
      expect(server.puts).toEqual([]);
      await user.click(within(confirmDialog()).getByRole('button', { name: 'キャンセル' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(slotSelect()).toHaveValue('');
      expect(participantHeading(2)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '対戦ペア（1組）' })).toBeInTheDocument();
      expect(server.puts).toEqual([]);
    });

    test('確認で続けると，時間帯の ○ の選手に置き換える', async () => {
      const server = setupServer(undefined, PAIRED);
      const user = userEvent.setup();
      await renderPage();

      await user.selectOptions(slotSelect(), C1);
      await user.click(within(confirmDialog()).getByRole('button', { name: '変更する' }));

      expect(slotSelect()).toHaveValue(C1);
      expect(selectedNames()).toEqual(['あ選手', 'い選手']);
      await waitFor(() =>
        expect(server.draft()).toMatchObject({ attendanceChoiceId: C1, participantIds: [P1, P2], pairs: [] }),
      );
    });

    test('ペアが消えない時間帯なら，確認を出さずにペアを残す', async () => {
      setupServer(undefined, draftOf({ participantIds: [P1, P2, P5], pairs: [draftPair(P1, P2)] }));
      const user = userEvent.setup();
      await renderPage();

      await user.selectOptions(slotSelect(), C1);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(slotSelect()).toHaveValue(C1);
      expect(participantHeading(2)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '対戦ペア（1組）' })).toBeInTheDocument();
    });

    test('「最新を取り込む」でペアが消えるときも確認し，キャンセルなら変えず，続ければ選び直す', async () => {
      const updated = attendanceDay();
      updated.slots[0] = { ...updated.slots[0], answers: { [P1]: 3, [P2]: 1, [P3]: 1 } };
      const server = setupServer(
        [jsonRes(attendanceDay()), jsonRes(updated)],
        draftOf({ attendanceChoiceId: C1, participantIds: [P1, P2], pairs: [draftPair(P1, P2)] }),
      );
      const user = userEvent.setup();
      await renderPage();

      await user.click(screen.getByRole('button', { name: '最新を取り込む' }));
      await waitFor(() => expect(confirmDialog()).toHaveTextContent('1 組'));
      await user.click(within(confirmDialog()).getByRole('button', { name: 'キャンセル' }));

      expect(slotSelect()).toHaveValue(C1);
      expect(screen.getByRole('heading', { name: '対戦ペア（1組）' })).toBeInTheDocument();
      expect(server.puts).toEqual([]);

      await user.click(screen.getByRole('button', { name: '最新を取り込む' }));
      await waitFor(() => expect(confirmDialog()).toHaveTextContent('1 組'));
      await user.click(within(confirmDialog()).getByRole('button', { name: '変更する' }));

      expect(selectedNames()).toEqual(['い選手', 'う選手']);
      await waitFor(() => expect(server.draft()).toMatchObject({ participantIds: [P2, P3], pairs: [] }));
    });
  });
});

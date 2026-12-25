import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';
import type { AttendanceDay, AttendanceDaySheet, AttendanceDaySlot } from '@/types/attendance';

import { AttendanceSlotSelector } from './AttendanceSlotSelector';

/**
 * 仕様（SPEC_01「対戦決定 > 出欠（調整さん）の反映」「出欠」/ Issue #208）:
 * - 今日の候補（時間帯）を選ぶ欄．「使わない」を選べる．「最新を取り込む」で取り込み直す
 * - 調整さんにつながらない出欠表は前回の取り込み内容と取得日時を使い，理由を表示する
 * - 選手に当たらなかった名前は「一致する選手がいない」と「同じ名前の選手が複数いる」に分けて表示する
 *   - 一致する選手がいない名前は，押すと選手登録（/o/<orgId>/players/new?fromAttendance=1&returnTo=）へ移る．移る前に名前と状態を保存する
 *   - 同じ名前の選手が複数いる名前は登録の導線を出さず，名前を区別できるように直すよう案内する
 * - 手で選手を選ぶ（対応づける）機能は作らない
 */

const ORG_ID = 'test-org-id';

function slot(overrides: Partial<AttendanceDaySlot> = {}): AttendanceDaySlot {
  return {
    choiceId: 'c1',
    sheetId: 's1',
    sheetTitle: '12月練習日程',
    label: '12/18(金) 18:00-19:30',
    timeLabel: '18:00-19:30',
    answers: { p1: 1, p2: 2, p3: 3, p4: 1 },
    ...overrides,
  };
}

function sheet(overrides: Partial<AttendanceDaySheet> = {}): AttendanceDaySheet {
  return {
    id: 's1',
    title: '12月練習日程',
    fetchedAt: '2026-12-18T09:00:00Z',
    refreshError: null,
    unmatchedNames: [],
    ambiguousNames: [],
    ...overrides,
  };
}

function day(overrides: Partial<AttendanceDay> = {}): AttendanceDay {
  return {
    date: '2026-12-18',
    slots: [slot(), slot({ choiceId: 'c2', label: '12/18(金) 19:30-21:00', timeLabel: '19:30-21:00', answers: { p1: 3 } })],
    sheets: [sheet()],
    ...overrides,
  };
}

function renderSelector(props: Partial<Parameters<typeof AttendanceSlotSelector>[0]> = {}) {
  const handlers = {
    onSelect: vi.fn(),
    onRefresh: vi.fn(),
    onBeforeRegisterPlayer: vi.fn(),
  };
  renderWithAuth(
    <AttendanceSlotSelector
      day={day()}
      selectedChoiceId={null}
      refreshing={false}
      error={null}
      {...handlers}
      {...props}
    />,
  );
  return { ...handlers, ...props };
}

function slotSelect() {
  return screen.getByRole('combobox', { name: /出欠.*時間帯/ });
}

describe('AttendanceSlotSelector', () => {
  describe('時間帯の選択', () => {
    test('「使わない」とその日の時間帯を選択肢に出し，時間帯には ○ の人数を添える', () => {
      renderSelector();

      const options = within(slotSelect()).getAllByRole('option');
      expect(options[0]).toHaveTextContent('使わない');
      expect(options).toHaveLength(3);
      expect(options[1]).toHaveTextContent('18:00-19:30');
      expect(options[1]).toHaveTextContent('○ 2 人');
      expect(options[2]).toHaveTextContent('19:30-21:00');
      expect(options[2]).toHaveTextContent('○ 0 人');
    });

    test('時間帯（time_label）が無い候補は候補の文字列で出す', () => {
      renderSelector({ day: day({ slots: [slot({ timeLabel: null, label: '12/18(金)' })] }) });

      expect(within(slotSelect()).getAllByRole('option')[1]).toHaveTextContent('12/18(金)');
    });

    test('選んでいなければ「使わない」，選んでいればその時間帯が選ばれている', () => {
      renderSelector({ selectedChoiceId: 'c2' });
      expect(slotSelect()).toHaveValue('c2');
    });

    test('時間帯を選ぶと onSelect にその時間帯を渡す', async () => {
      const user = userEvent.setup();
      const { onSelect } = renderSelector();

      await user.selectOptions(slotSelect(), 'c1');

      expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ choiceId: 'c1' }));
    });

    test('「使わない」を選ぶと onSelect に null を渡す', async () => {
      const user = userEvent.setup();
      const { onSelect } = renderSelector({ selectedChoiceId: 'c1' });

      await user.selectOptions(slotSelect(), '');

      expect(onSelect).toHaveBeenCalledWith(null);
    });

    test('△ の選手は選ばない旨の説明がある', () => {
      renderSelector();
      expect(screen.getByText(/△ の選手は印が付くだけで、選びません/)).toBeInTheDocument();
    });

    test('出欠表が複数あるときは時間帯に出欠表の名前を添える', () => {
      renderSelector({
        day: day({
          slots: [slot(), slot({ choiceId: 'c9', sheetId: 's2', sheetTitle: '別の出欠表', answers: {} })],
          sheets: [sheet(), sheet({ id: 's2', title: '別の出欠表' })],
        }),
      });

      const options = within(slotSelect()).getAllByRole('option');
      expect(options[1]).toHaveTextContent('12月練習日程');
      expect(options[2]).toHaveTextContent('別の出欠表');
    });
  });

  describe('最新を取り込む', () => {
    test('押すと onRefresh を呼ぶ', async () => {
      const user = userEvent.setup();
      const { onRefresh } = renderSelector();

      await user.click(screen.getByRole('button', { name: '最新を取り込む' }));

      expect(onRefresh).toHaveBeenCalledTimes(1);
    });

    test('取り込み中は押せない', () => {
      renderSelector({ refreshing: true });
      expect(screen.getByRole('button', { name: /取り込み中/ })).toBeDisabled();
    });

    test('取り込みのエラーを表示する', () => {
      renderSelector({ error: '調整さんにつながりませんでした' });
      expect(screen.getByText('調整さんにつながりませんでした')).toBeInTheDocument();
    });

    test('調整さんにつながらなかった出欠表は理由と，前回の内容を使っていることを表示する', () => {
      renderSelector({ day: day({ sheets: [sheet({ refreshError: '調整さんにつながりませんでした' })] }) });
      expect(screen.getByText(/調整さんにつながりませんでした.*前回取り込んだ内容を使っています/)).toBeInTheDocument();
    });

    test('最終取り込み日時を表示する', () => {
      renderSelector();
      expect(screen.getByText(/最終取り込み/)).toBeInTheDocument();
    });
  });

  describe('一致する選手がいない名前', () => {
    test('名前ごとに選手登録へのリンクを出す（URL には戻り先だけを渡し，名前は入れない）', () => {
      renderSelector({ day: day({ sheets: [sheet({ unmatchedNames: ['田中 一郎', '見学者'] })] }) });

      expect(screen.getByText(/一致する選手がいない名前/)).toBeInTheDocument();
      const link = screen.getByRole('link', { name: '田中 一郎' });
      const href = new URL(link.getAttribute('href') ?? '', 'http://localhost');
      expect(href.pathname).toBe(`/o/${ORG_ID}/players/new`);
      expect(Object.fromEntries(href.searchParams)).toEqual({ fromAttendance: '1', returnTo: `/o/${ORG_ID}/matches` });
      expect(screen.getByRole('link', { name: '見学者' })).toBeInTheDocument();
    });

    test('調整さんの名前を直す案内と，出欠表への導線がある', () => {
      renderSelector({ day: day({ sheets: [sheet({ unmatchedNames: ['田中一郎'] })] }) });

      expect(screen.getByText(/調整さんの名前をアプリの選手名と同じに直してください/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '出欠表で確認' })).toHaveAttribute('href', `/o/${ORG_ID}/attendance/s1`);
    });

    test('名前を押すと移る前に名前を sessionStorage に保存し，onBeforeRegisterPlayer を呼ぶ', async () => {
      sessionStorage.clear();
      const user = userEvent.setup();
      const { onBeforeRegisterPlayer } = renderSelector({
        day: day({ sheets: [sheet({ unmatchedNames: ['田中一郎'] })] }),
      });

      await user.click(screen.getByRole('link', { name: '田中一郎' }));

      expect(onBeforeRegisterPlayer).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem('attendanceRegisterName')).toBe('田中一郎');
      sessionStorage.clear();
    });

    test('名前が無ければ警告を出さない', () => {
      renderSelector();
      expect(screen.queryByText(/一致する選手がいない/)).not.toBeInTheDocument();
      expect(screen.queryByText(/同じ名前の選手が複数います/)).not.toBeInTheDocument();
    });
  });

  describe('同じ名前の選手が複数いる名前', () => {
    test('「同じ名前の選手が複数います」と警告し，選手登録のリンクは出さない', () => {
      renderSelector({ day: day({ sheets: [sheet({ ambiguousNames: ['山田太郎'] })] }) });

      expect(screen.getByText(/同じ名前の選手が複数います/)).toHaveTextContent('山田太郎');
      expect(screen.queryByRole('link', { name: '山田太郎' })).not.toBeInTheDocument();
      const links = screen.getAllByRole('link');
      for (const link of links) {
        expect(link.getAttribute('href')).not.toContain('/players/new');
      }
    });

    test('名前を区別できるように直す案内を出す', () => {
      renderSelector({ day: day({ sheets: [sheet({ ambiguousNames: ['山田太郎'] })] }) });
      expect(screen.getByText(/区別できる名前に直してください/)).toBeInTheDocument();
    });

    test('一致しない名前と同姓同名の名前は分けて出す', () => {
      renderSelector({
        day: day({ sheets: [sheet({ unmatchedNames: ['田中一郎'], ambiguousNames: ['山田太郎'] })] }),
      });

      expect(screen.getByRole('link', { name: '田中一郎' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: '山田太郎' })).not.toBeInTheDocument();
      expect(screen.getByText(/一致する選手がいない名前/)).not.toHaveTextContent('山田太郎');
    });
  });

  test('手で選手を選ぶ（名前と選手を対応づける）欄は無い（時間帯の選択欄だけ）', () => {
    renderSelector({
      day: day({ sheets: [sheet({ unmatchedNames: ['田中一郎'], ambiguousNames: ['山田太郎'] })] }),
    });

    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText(/選手ではない/)).not.toBeInTheDocument();
  });
  describe('アプリの出欠表（Issue #274）', () => {
    test('アプリの出欠表には最終取り込み日時を出さない', () => {
      renderSelector({ day: day({ sheets: [sheet({ source: 'app' })] }) });
      expect(screen.queryByText(/最終取り込み/)).not.toBeInTheDocument();
    });

    test('調整さんとアプリの出欠表が混ざるときは，調整さんの出欠表にだけ最終取り込み日時を出す', () => {
      renderSelector({
        day: day({
          sheets: [
            sheet({ id: 's1', title: '調整さんの表', source: 'chouseisan' }),
            sheet({ id: 's2', title: 'アプリの表', source: 'app' }),
          ],
        }),
      });
      const lines = screen.getAllByText(/最終取り込み/);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toHaveTextContent('調整さんの表');
    });

    test('source を省略した出欠表は調整さんとして扱い，最終取り込み日時を出す', () => {
      renderSelector({ day: day({ sheets: [sheet({ source: undefined })] }) });
      expect(screen.getByText(/最終取り込み/)).toBeInTheDocument();
    });

    test('アプリの出欠表の一致しない名前には，調整さんではなく出欠表の回答の名前を直す案内を出す', () => {
      renderSelector({ day: day({ sheets: [sheet({ source: 'app', unmatchedNames: ['田中一郎'] })] }) });
      expect(screen.queryByText(/調整さんの名前/)).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: '田中一郎' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '出欠表で確認' })).toHaveAttribute('href', `/o/${ORG_ID}/attendance/s1`);
    });
  });

  describe('取り込み元に合わせた文言（Issue #299）', () => {
    const twoSlots = [slot(), slot({ choiceId: 'c9', sheetId: 's2', sheetTitle: '別の表' })];
    const label = (name: string) => screen.queryByRole('combobox', { name });
    const optionTexts = () =>
      within(slotSelect())
        .getAllByRole('option')
        .slice(1)
        .map((o) => o.textContent);

    test.each([
      ['source が chouseisan', 'chouseisan' as const],
      ['source を省略', undefined],
    ])('調整さんだけの日（%s）は従来の文言で，選択肢に取り込み元を付けない', (_label, source) => {
      renderSelector({
        day: day({ slots: twoSlots, sheets: [sheet({ source }), sheet({ id: 's2', title: '別の表', source })] }),
      });

      expect(label('出欠（調整さん）の時間帯')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '最新を取り込む' })).toBeInTheDocument();
      expect(optionTexts()).toEqual(['12月練習日程 18:00-19:30（○ 2 人）', '別の表 18:00-19:30（○ 2 人）']);
    });

    test('アプリだけの日は「出欠の時間帯」「読み直す」にし，「調整さん」の語を出さない', () => {
      renderSelector({
        day: day({
          slots: twoSlots,
          sheets: [
            sheet({ source: 'app', unmatchedNames: ['田中一郎'], ambiguousNames: ['山田太郎'] }),
            sheet({ id: 's2', title: '別の表', source: 'app' }),
          ],
        }),
      });

      expect(label('出欠の時間帯')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '読み直す' })).toBeEnabled();
      expect(screen.queryByRole('button', { name: '最新を取り込む' })).not.toBeInTheDocument();
      expect(optionTexts()).toEqual(['12月練習日程 18:00-19:30（○ 2 人）', '別の表 18:00-19:30（○ 2 人）']);
      expect(document.body).not.toHaveTextContent('調整さん');
    });

    test('アプリだけの日の読み直し中は「取り込み中」と出さず，押せない', () => {
      renderSelector({ refreshing: true, day: day({ sheets: [sheet({ source: 'app' })] }) });

      expect(screen.getByRole('button', { name: /読み直し中/ })).toBeDisabled();
      expect(screen.queryByText(/取り込み中/)).not.toBeInTheDocument();
    });

    test('混在する日は「出欠の時間帯」「最新を取り込む」にし，選択肢の先頭に取り込み元を付ける（省略は調整さん）', () => {
      renderSelector({
        day: day({
          slots: twoSlots,
          sheets: [sheet({ source: undefined }), sheet({ id: 's2', title: '別の表', source: 'app' })],
        }),
      });

      expect(label('出欠の時間帯')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '最新を取り込む' })).toBeInTheDocument();
      expect(optionTexts()).toEqual([
        '調整さん: 12月練習日程 18:00-19:30（○ 2 人）',
        'アプリ: 別の表 18:00-19:30（○ 2 人）',
      ]);
    });
  });
});

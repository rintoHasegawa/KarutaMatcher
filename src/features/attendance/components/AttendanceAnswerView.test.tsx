import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { grayTextShade } from '@/test-utils/gray-shade';
import type { PublicAttendanceSheet } from '@/types/attendance';

import { AttendanceAnswerView } from './AttendanceAnswerView';

/**
 * 仕様（SPEC_01「アプリの出欠表」回答用ページ / SPEC_02「出欠の回答用 URL（ログインしない回答）」/ Issue #274）:
 * - /a/<token>（ログイン不要）: かるた会名・出欠表の名前・回答フォーム・全員の回答の表・コメント
 * - 回答は POST /api/attendance-answer/<token> に { name, comment?, answers } を送る
 * - 回答のあとは全員の回答を読み直す
 * - 表の名前を押すと，その人の回答をフォームに入れて直せる
 * - 候補が変わった（409）等のエラーは API のメッセージを出す
 */

const TOKEN = 'A'.repeat(43);
const ENDPOINT = `/api/attendance-answer/${TOKEN}`;

function sheet(overrides: Partial<PublicAttendanceSheet> = {}): PublicAttendanceSheet {
  return {
    orgName: 'テストかるた会',
    title: '2027年1月の練習',
    // 表示の順（position は回答の配列の添字．表示の順と一致しないことがある）
    choices: [
      { id: 'c-a', position: 1, label: '1/6(水) 18:00-21:00' },
      { id: 'c-b', position: 0, label: '1/13(水) 18:00-21:00' },
    ],
    responses: [
      { id: 'r1', name: '山田太郎', comment: '遅れます', answers: [3, 1] },
      { id: 'r2', name: '佐藤花子', comment: null, answers: [1, 2] },
    ],
    playerNames: ['山田太郎', '佐藤花子', '田中三郎'],
    ...overrides,
  };
}

function okRes(data: unknown, status = 200) {
  return { ok: true, status, json: async () => data };
}

function fetchMock() {
  return fetch as ReturnType<typeof vi.fn>;
}

function postCalls() {
  return fetchMock().mock.calls.filter((c) => String(c[0]) === ENDPOINT && (c[1] as RequestInit)?.method === 'POST');
}

function getCalls() {
  return fetchMock().mock.calls.filter((c) => String(c[0]) === ENDPOINT && (c[1] as RequestInit)?.method !== 'POST');
}

describe('AttendanceAnswerView', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('表示', () => {
    test('かるた会名と出欠表の名前を出す', () => {
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      expect(screen.getByText('テストかるた会')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '2027年1月の練習' })).toBeInTheDocument();
    });

    test('全員の回答を候補 × 回答者の表に出す（回答は候補の position で引く）', () => {
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      const table = screen.getByRole('table');
      expect(screen.getByText(/みんなの回答（2 人）/)).toBeInTheDocument();
      const rowA = within(table).getByRole('row', { name: /1\/6\(水\)/ });
      // ○ の人数・△ の人数・山田・佐藤
      expect(within(rowA).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1', '1', '○', '△']);
      const rowB = within(table).getByRole('row', { name: /1\/13\(水\)/ });
      expect(within(rowB).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1', '0', '×', '○']);
    });

    test('×（不参加）は読める濃さで，未回答の「－」より濃い（SPEC_01「配色」）', () => {
      const responses: PublicAttendanceSheet['responses'] = [
        { id: 'r1', name: '山田太郎', comment: null, answers: [3, 0] },
      ];
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet({ responses })} />);

      const no = screen.getByRole('cell', { name: '×' });
      const none = screen.getByRole('cell', { name: '－' });
      expect(grayTextShade(no)).toBeGreaterThanOrEqual(500);
      expect(grayTextShade(no)).toBeGreaterThan(grayTextShade(none));
    });

    test('候補は渡された順（表示の順）で並べる', () => {
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
      expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual([
        '1/6(水) 18:00-21:00',
        '1/13(水) 18:00-21:00',
      ]);
    });

    test('コメントを名前とともに出す', () => {
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      const section = screen.getByRole('heading', { name: 'コメント' }).closest('section');
      if (!section) throw new Error('コメントの欄が見つかりません');
      expect(section).toHaveTextContent('山田太郎');
      expect(section).toHaveTextContent('遅れます');
      expect(section).not.toHaveTextContent('佐藤花子');
    });

    test('回答が無ければ「まだ回答はありません」と出す', () => {
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet({ responses: [] })} />);

      expect(screen.getByText('まだ回答はありません。')).toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    test('候補が無ければ回答フォームを出さない', () => {
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet({ choices: [] })} />);

      expect(screen.getByText('候補がありません。')).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: '名前' })).not.toBeInTheDocument();
    });
  });

  describe('回答する', () => {
    test('回答を POST し，成功したら全員の回答を読み直して表に出す', async () => {
      const after = sheet({
        responses: [...sheet().responses, { id: 'r3', name: '田中三郎', comment: null, answers: [0, 1] }],
      });
      fetchMock().mockImplementation((_url: string, init?: RequestInit) =>
        Promise.resolve(init?.method === 'POST' ? okRes({ success: true }) : okRes(after)),
      );
      const user = userEvent.setup();
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      await user.type(screen.getByRole('combobox', { name: '名前' }), '田中三郎');
      await user.click(screen.getByRole('button', { name: '1/6(水) 18:00-21:00 参加' }));
      await user.click(screen.getByRole('button', { name: '回答する' }));

      await waitFor(() => expect(postCalls()).toHaveLength(1));
      const init = postCalls()[0][1] as RequestInit;
      expect(JSON.parse(String(init.body))).toEqual({ name: '田中三郎', comment: null, answers: { 'c-a': 1 } });
      expect(await screen.findByRole('status')).toHaveTextContent('田中三郎 さんの回答を保存しました。');
      await waitFor(() => expect(getCalls().length).toBeGreaterThanOrEqual(1));
      expect(await screen.findByText(/みんなの回答（3 人）/)).toBeInTheDocument();
      // 送信後はフォームを空に戻す
      expect(screen.getByRole('combobox', { name: '名前' })).toHaveValue('');
    });

    test('回答は Cookie を使うかるた会の API ではなく，トークンの API に送る', async () => {
      fetchMock().mockResolvedValue(okRes(sheet()));
      const user = userEvent.setup();
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      await user.type(screen.getByRole('combobox', { name: '名前' }), '見学者');
      await user.click(screen.getByRole('button', { name: '回答する' }));

      await waitFor(() => expect(postCalls()).toHaveLength(1));
      for (const c of fetchMock().mock.calls) {
        expect(String(c[0])).toBe(ENDPOINT);
      }
    });

    test('候補が変わった（409）なら API のメッセージを出し，入力を残す', async () => {
      fetchMock().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({ error: '候補が変わりました。画面を読み込み直してから回答してください' }),
      });
      const user = userEvent.setup();
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      await user.type(screen.getByRole('combobox', { name: '名前' }), '田中三郎');
      await user.click(screen.getByRole('button', { name: '回答する' }));

      expect(await screen.findByText('候補が変わりました。画面を読み込み直してから回答してください')).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: '名前' })).toHaveValue('田中三郎');
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });

    test('通信エラーなら通信エラーの定型文を出す', async () => {
      fetchMock().mockRejectedValue(new TypeError('network'));
      const user = userEvent.setup();
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      await user.type(screen.getByRole('combobox', { name: '名前' }), '田中三郎');
      await user.click(screen.getByRole('button', { name: '回答する' }));

      expect(await screen.findByText(/サーバーに接続できませんでした/)).toBeInTheDocument();
    });
  });

  describe('表の名前を押して直す', () => {
    test('名前を押すとその人の回答（名前・○△×・コメント）がフォームに入る', async () => {
      const user = userEvent.setup();
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      await user.click(within(screen.getByRole('table')).getByRole('button', { name: '山田太郎' }));

      expect(screen.getByRole('heading', { name: '山田太郎 さんの回答を直す' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: '名前' })).toHaveValue('山田太郎');
      expect(screen.getByLabelText('コメント（任意）')).toHaveValue('遅れます');
      // 山田: position 0 = ×（c-b），position 1 = ○（c-a）
      expect(screen.getByRole('button', { name: '1/6(水) 18:00-21:00 参加' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: '1/13(水) 18:00-21:00 不参加' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    test('直して送ると同じ名前で POST する（同じ名前の回答は上書き）', async () => {
      fetchMock().mockResolvedValue(okRes(sheet()));
      const user = userEvent.setup();
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      await user.click(within(screen.getByRole('table')).getByRole('button', { name: '山田太郎' }));
      await user.click(screen.getByRole('button', { name: '1/6(水) 18:00-21:00 未定' }));
      await user.click(screen.getByRole('button', { name: '回答する' }));

      await waitFor(() => expect(postCalls()).toHaveLength(1));
      expect(JSON.parse(String((postCalls()[0][1] as RequestInit).body))).toEqual({
        name: '山田太郎',
        comment: '遅れます',
        answers: { 'c-a': 2, 'c-b': 3 },
      });
    });

    test('キャンセルすると新しい回答のフォームに戻る', async () => {
      const user = userEvent.setup();
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);

      await user.click(within(screen.getByRole('table')).getByRole('button', { name: '山田太郎' }));
      await user.click(screen.getByRole('button', { name: 'キャンセル' }));

      expect(screen.getByRole('heading', { name: '回答する' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: '名前' })).toHaveValue('');
    });
  });
});

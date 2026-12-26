import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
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
 * - 直すときは回答の ID（responseId）を送り，名前も変えられる（Issue #415）．変えた名前の回答がほかにあるとき・
 *   直していた回答が消されていたときは保存せずに知らせ，入力を残して全員の回答を読み直す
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

    test('直して送ると，その回答の ID（responseId）を付けて POST する', async () => {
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
        responseId: 'r1',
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

  describe('直すときの名前の変更と，ほかの人の変更（Issue #415）', () => {
    const NAME_TAKEN = { status: 409, error: ATTENDANCE_MESSAGES.nameTaken };
    const GONE = { status: 404, error: ATTENDANCE_MESSAGES.responseNotFound };
    const [YAMADA, SATO] = sheet().responses;

    /** POST に順に返す失敗（尽きたら成功）と，読み直しで返す出欠表（null は読み直しの失敗） */
    function setupFetch(failures: { status: number; error: string }[], getLatest: () => PublicAttendanceSheet | null) {
      const queue = [...failures];
      fetchMock().mockImplementation(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          const failure = queue.shift();
          if (!failure) return okRes({ success: true });
          return { ok: false, status: failure.status, json: async () => ({ error: failure.error }) };
        }
        const latest = getLatest();
        return latest ? okRes(latest) : { ok: false, status: 500, json: async () => ({}) };
      });
    }

    function bodies() {
      return postCalls().map((c) => JSON.parse(String((c[1] as RequestInit).body)));
    }

    const nameInput = () => screen.getByRole('combobox', { name: '名前' });

    async function pressName(user: ReturnType<typeof userEvent.setup>, name: string) {
      await user.click(within(screen.getByRole('table')).getByRole('button', { name }));
    }

    async function send(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: '回答する' }));
    }

    /** 山田太郎の回答を開き，名前を変えて送る */
    async function renameAndSend(newName: string) {
      const user = userEvent.setup();
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);
      await pressName(user, '山田太郎');
      await user.clear(nameInput());
      await user.type(nameInput(), newName);
      await send(user);
      return user;
    }

    test('名前を変えて送ると responseId と新しい名前を送り，1 人分のまま名前が変わった表を出す', async () => {
      setupFetch([], () => sheet({ responses: [{ ...YAMADA, name: '山田次郎' }, SATO] }));
      await renameAndSend('山田次郎');

      expect(await screen.findByRole('status')).toHaveTextContent('山田次郎 さんの回答を保存しました。');
      expect(bodies()).toEqual([
        { name: '山田次郎', comment: '遅れます', answers: { 'c-a': 1, 'c-b': 3 }, responseId: 'r1' },
      ]);
      expect(screen.getByText(/みんなの回答（2 人）/)).toBeInTheDocument();
      expect(within(screen.getByRole('table')).getByRole('button', { name: '山田次郎' })).toBeInTheDocument();
      expect(within(screen.getByRole('table')).queryByRole('button', { name: '山田太郎' })).not.toBeInTheDocument();
    });

    test('直した後の新しい回答には responseId を付けない', async () => {
      setupFetch([], () => sheet());
      const user = await renameAndSend('山田次郎');
      await screen.findByRole('status');

      await user.type(nameInput(), '田中三郎');
      await send(user);

      await waitFor(() => expect(postCalls()).toHaveLength(2));
      expect(bodies()[1]).not.toHaveProperty('responseId');
    });

    test('新しい回答では上書き，直すときは名前が変わることを案内する', async () => {
      const user = userEvent.setup();
      render(<AttendanceAnswerView token={TOKEN} initialSheet={sheet()} />);
      expect(screen.getByText(/同じ名前で回答し直すと、前の回答を上書きします/)).toBeInTheDocument();

      await pressName(user, '山田太郎');

      expect(screen.getByText(/名前を変えると、この回答の名前が変わります/)).toBeInTheDocument();
      expect(screen.queryByText(/前の回答を上書きします/)).not.toBeInTheDocument();
    });

    test('変えた名前の回答がほかにあれば知らせ，入力を残して全員の回答を読み直す', async () => {
      const tanaka: PublicAttendanceSheet['responses'][number] = { id: 'r3', name: '田中三郎', comment: null, answers: [1, 1] };
      setupFetch([NAME_TAKEN], () => sheet({ responses: [YAMADA, SATO, tanaka] }));
      const user = await renameAndSend('田中三郎');

      expect(await screen.findByRole('alert')).toHaveTextContent(ATTENDANCE_MESSAGES.answerNameTaken('田中三郎'));
      expect(await screen.findByText(/みんなの回答（3 人）/)).toBeInTheDocument();
      expect(nameInput()).toHaveValue('田中三郎');
      expect(screen.getByLabelText('コメント（任意）')).toHaveValue('遅れます');
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      // 直している回答はそのまま（送り直しても，新しい回答として上書きしない）
      await send(user);
      await waitFor(() => expect(postCalls()).toHaveLength(2));
      expect(bodies()[1].responseId).toBe('r1');
    });

    test('直していた回答が消されていたら，入力を残して新しい回答のフォームに変え，もう一度送ると新しい回答になる', async () => {
      setupFetch([GONE], () => sheet({ responses: [SATO] }));
      const user = await renameAndSend('山田次郎');

      expect(await screen.findByRole('alert')).toHaveTextContent(ATTENDANCE_MESSAGES.answerGone);
      expect(await screen.findByRole('heading', { name: '回答する' })).toBeInTheDocument();
      expect(nameInput()).toHaveValue('山田次郎');
      expect(screen.getByLabelText('コメント（任意）')).toHaveValue('遅れます');
      expect(screen.getByText(/みんなの回答（1 人）/)).toBeInTheDocument();

      await send(user);

      expect(await screen.findByRole('status')).toHaveTextContent('山田次郎 さんの回答を保存しました。');
      expect(bodies()[1]).toEqual({ name: '山田次郎', comment: '遅れます', answers: { 'c-a': 1, 'c-b': 3 } });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    // 表記の違い（空白）だけの名前も同じ名前として扱う
    test.each(['佐藤花子', '佐藤　花子'])(
      '消されていて，入れた名前「%s」の回答がほかにあれば，同じ名前の案内で止め，送り直しても上書きしない',
      async (name) => {
        setupFetch([GONE, GONE], () => sheet({ responses: [SATO] }));
        const user = await renameAndSend(name);

        expect(await screen.findByRole('alert')).toHaveTextContent(/さんの回答がすでにあるため、保存しませんでした/);
        expect(screen.queryByText(ATTENDANCE_MESSAGES.answerGone)).not.toBeInTheDocument();
        expect(nameInput()).toHaveValue(name);

        await send(user);

        await waitFor(() => expect(postCalls()).toHaveLength(2));
        // responseId の無い送信は同じ名前の回答を上書きするため，付けたまま送る
        expect(bodies().map((b) => b.responseId)).toEqual(['r1', 'r1']);
        expect(await screen.findByRole('alert')).toHaveTextContent(/さんの回答がすでにあるため、保存しませんでした/);
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
      },
    );

    test('消されていて読み直しにも失敗したら，新しい回答に切り替えず，読み直せてから切り替える', async () => {
      let latest: PublicAttendanceSheet | null = null;
      setupFetch([GONE, GONE], () => latest);
      const user = await renameAndSend('山田次郎');

      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(nameInput()).toHaveValue('山田次郎');
      expect(screen.getByRole('heading', { name: '山田太郎 さんの回答を直す' })).toBeInTheDocument();

      latest = sheet({ responses: [SATO] });
      await send(user);
      expect(await screen.findByRole('heading', { name: '回答する' })).toBeInTheDocument();
      expect(bodies()[1].responseId).toBe('r1');

      await send(user);
      expect(await screen.findByRole('status')).toBeInTheDocument();
      expect(bodies()[2]).not.toHaveProperty('responseId');
    });

    test('別の名前を押すと，前のエラーを消してその人の回答を入れる', async () => {
      setupFetch([NAME_TAKEN], () => sheet());
      const user = await renameAndSend('佐藤花子');
      await screen.findByRole('alert');

      await pressName(user, '佐藤花子');

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '佐藤花子 さんの回答を直す' })).toBeInTheDocument();
      await send(user);
      await waitFor(() => expect(postCalls()).toHaveLength(2));
      expect(bodies()[1]).toEqual({ name: '佐藤花子', comment: null, answers: { 'c-a': 2, 'c-b': 1 }, responseId: 'r2' });
    });

    test('キャンセルすると前のエラーを消す', async () => {
      setupFetch([NAME_TAKEN], () => sheet());
      const user = await renameAndSend('佐藤花子');
      await screen.findByRole('alert');

      await user.click(screen.getByRole('button', { name: 'キャンセル' }));

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(nameInput()).toHaveValue('');
    });
  });
});

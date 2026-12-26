import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { AttendanceResponse, AttendanceSheetDetail } from '@/types/attendance';

import { AppAttendanceSheetTools } from './AppAttendanceSheetTools';

/**
 * 仕様（SPEC_01「アプリの出欠表」/ SPEC_02 権限表・「出欠の回答用 URL」/ Issue #274）:
 * - 回答用 URL（/a/<token>）の表示・コピー・開く: editor 以上（API が editor 以上にだけ answerPath を返す）
 * - URL を作り直す: master 以上（確認ダイアログ．前の URL は使えなくなる）
 * - 出欠表を編集（名前・候補）: master 以上
 * - 回答の修正・削除: master 以上．直すフォームにも選手名の候補と「選手の一覧にない名前です」の案内を出す（Issue #301）
 */

const TOKEN = 'B'.repeat(43);
const CHOICE_A = '11111111-1111-4111-8111-111111111111';
const CHOICE_B = '22222222-2222-4222-8222-222222222222';
const CHOICE_C = '33333333-3333-4333-8333-333333333333';

function response(overrides: Partial<AttendanceResponse>): AttendanceResponse {
  return {
    id: crypto.randomUUID(),
    name: '名前',
    comment: null,
    answers: [0, 0],
    playerId: null,
    status: 'matched',
    ...overrides,
  };
}

function detail(overrides: Partial<AttendanceSheetDetail> = {}): AttendanceSheetDetail {
  return {
    id: 'sheet-1',
    title: '2027年1月の練習',
    source: 'app',
    sourceUrl: null,
    fetchedAt: '2026-12-18T09:00:00Z',
    answerPath: `/a/${TOKEN}`,
    choices: [
      { id: CHOICE_A, position: 1, label: '1/6(水) 18:00-21:00', date: '2027-01-06', timeLabel: '18:00-21:00' },
      { id: CHOICE_B, position: 0, label: '1/13(水)', date: '2027-01-13', timeLabel: null },
    ],
    responses: [
      response({ id: 'r1', name: '山田太郎', answers: [3, 1], comment: '遅れます' }),
      response({ id: 'r2', name: '見学者', answers: [1, 0], status: 'unmatched' }),
    ],
    ...overrides,
  };
}

function renderTools(props: Partial<Parameters<typeof AppAttendanceSheetTools>[0]> = {}) {
  const handlers = {
    update: vi.fn().mockResolvedValue({ kind: 'saved' }),
    regenerateLink: vi.fn().mockResolvedValue(true),
    saveResponse: vi.fn().mockResolvedValue(true),
    deleteResponse: vi.fn().mockResolvedValue(true),
  };
  render(<AppAttendanceSheetTools sheet={detail()} busy={false} canManage {...handlers} {...props} />);
  return handlers;
}

/** 出力の並びの確認・props を変えた再描画に使う */
function renderWithContainer(props: Partial<Parameters<typeof AppAttendanceSheetTools>[0]> = {}) {
  const element = (overrides: typeof props) => (
    <AppAttendanceSheetTools
      sheet={detail()}
      busy={false}
      canManage
      update={vi.fn()}
      regenerateLink={vi.fn()}
      saveResponse={vi.fn()}
      deleteResponse={vi.fn()}
      {...overrides}
    />
  );
  const { container, rerender } = render(element(props));
  return { container, rerenderTools: (overrides: typeof props = {}) => rerender(element(overrides)) };
}

const fetchMock = vi.fn();

function playersRes(...names: string[]) {
  return { ok: true, status: 200, json: async () => names.map((name) => ({ name })) };
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(playersRes('山田太郎'));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ANSWER_URL = `${window.location.origin}/a/${TOKEN}`;

describe('AppAttendanceSheetTools', () => {
  describe('回答用 URL', () => {
    test('画面のオリジンで回答用 URL を出し，「開く」でその URL を開く', () => {
      renderTools();

      expect(screen.getByLabelText('回答用 URL')).toHaveValue(ANSWER_URL);
      const open = screen.getByRole('link', { name: '開く' });
      expect(open).toHaveAttribute('href', ANSWER_URL);
      expect(open).toHaveAttribute('target', '_blank');
      expect(open.getAttribute('rel')).toContain('noopener');
    });

    test('「コピー」でクリップボードに URL を入れ，「コピーしました」と出す', async () => {
      const user = userEvent.setup();
      renderTools();

      await user.click(screen.getByRole('button', { name: 'コピー' }));

      expect(await navigator.clipboard.readText()).toBe(ANSWER_URL);
      expect(screen.getByRole('button', { name: 'コピーしました' })).toBeInTheDocument();
    });

    test('editor（管理できない）には URL だけ出し，作り直し・編集・回答の修正は出さない', () => {
      renderTools({ canManage: false });

      expect(screen.getByLabelText('回答用 URL')).toHaveValue(ANSWER_URL);
      expect(screen.getByRole('button', { name: 'コピー' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'URL を作り直す' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '出欠表を編集' })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: '回答の修正・削除' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '直す' })).not.toBeInTheDocument();
    });

    test('URL を受け取れない（viewer）ときは URL を出さない', () => {
      renderTools({ canManage: false, sheet: detail({ answerPath: null }) });

      expect(screen.queryByLabelText('回答用 URL')).not.toBeInTheDocument();
      expect(screen.queryByText(new RegExp(TOKEN))).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /回答用 URL を発行/ })).not.toBeInTheDocument();
    });

    test('master が「URL を作り直す」を押すと，前の URL が使えなくなる旨を確認してから作り直す', async () => {
      const user = userEvent.setup();
      const { regenerateLink } = renderTools();

      await user.click(screen.getByRole('button', { name: 'URL を作り直す' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('今の URL は使えなくなる');
      expect(regenerateLink).not.toHaveBeenCalled();

      await user.click(within(dialog).getByRole('button', { name: '作り直す' }));

      await waitFor(() => expect(regenerateLink).toHaveBeenCalledTimes(1));
    });

    test('作り直しをキャンセルすると作り直さない', async () => {
      const user = userEvent.setup();
      const { regenerateLink } = renderTools();

      await user.click(screen.getByRole('button', { name: 'URL を作り直す' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'キャンセル' }));

      expect(regenerateLink).not.toHaveBeenCalled();
    });

    test('master で URL が無ければ発行できる', async () => {
      const user = userEvent.setup();
      const { regenerateLink } = renderTools({ sheet: detail({ answerPath: null }) });

      await user.click(screen.getByRole('button', { name: '回答用 URL を発行' }));

      expect(regenerateLink).toHaveBeenCalledTimes(1);
    });
  });

  describe('出欠表を編集（master）', () => {
    test('「出欠表を編集」で今の名前・候補を入れたフォームを出す', async () => {
      const user = userEvent.setup();
      renderTools();

      await user.click(screen.getByRole('button', { name: '出欠表を編集' }));

      expect(screen.getByLabelText('出欠表の名前')).toHaveValue('2027年1月の練習');
      expect(screen.getByLabelText('候補 1 の日付')).toHaveValue('2027-01-06');
      expect(screen.getByLabelText('候補 1 の時間帯')).toHaveValue('18:00-21:00');
      expect(screen.getByLabelText('候補 2 の日付')).toHaveValue('2027-01-13');
    });

    test('保存すると update に名前と候補（id 付き）を渡し，成功したらフォームを閉じる', async () => {
      const user = userEvent.setup();
      const { update } = renderTools();

      await user.click(screen.getByRole('button', { name: '出欠表を編集' }));
      await user.click(screen.getByRole('button', { name: '候補 2 を削除' }));
      await user.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() =>
        expect(update).toHaveBeenCalledWith(
          '2027年1月の練習',
          [{ id: CHOICE_A, date: '2027-01-06', timeLabel: '18:00-21:00' }],
          {
            title: '2027年1月の練習',
            choices: [
              { id: CHOICE_A, date: '2027-01-06', timeLabel: '18:00-21:00' },
              { id: CHOICE_B, date: '2027-01-13', timeLabel: null },
            ],
          },
        ),
      );
      await waitFor(() => expect(screen.queryByLabelText('出欠表の名前')).not.toBeInTheDocument());
    });

    test('保存に失敗したらフォームを残す', async () => {
      const user = userEvent.setup();
      const update = vi.fn().mockResolvedValue({ kind: 'failed' });
      renderTools({ update });

      await user.click(screen.getByRole('button', { name: '出欠表を編集' }));
      await user.click(screen.getByRole('button', { name: '保存' }));

      expect(update).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('出欠表の名前')).toBeInTheDocument();
    });

    test('ほかの人が先に変えていたら，フォームを残して知らせ，もう一度保存できたら閉じる（Issue #415）', async () => {
      const user = userEvent.setup();
      const latest = detail({
        choices: [
          ...detail().choices,
          { id: CHOICE_C, position: 2, label: '1/20(水)', date: '2027-01-20', timeLabel: null },
        ],
      });
      const update = vi.fn().mockResolvedValueOnce({ kind: 'conflict', latest }).mockResolvedValue({ kind: 'saved' });
      renderTools({ update });

      await user.click(screen.getByRole('button', { name: '出欠表を編集' }));
      await user.click(screen.getByRole('button', { name: '候補 2 を削除' }));
      await user.click(screen.getByRole('button', { name: '保存' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('「1/20(水)」が追加されています');
      expect(screen.getByLabelText('候補 2 の日付')).toHaveValue('2027-01-20');

      await user.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => expect(screen.queryByLabelText('出欠表の名前')).not.toBeInTheDocument());
      expect(update.mock.calls[1]).toEqual([
        '2027年1月の練習',
        [
          { id: CHOICE_A, date: '2027-01-06', timeLabel: '18:00-21:00' },
          { id: CHOICE_C, date: '2027-01-20', timeLabel: null },
        ],
        {
          title: '2027年1月の練習',
          choices: [
            { id: CHOICE_A, date: '2027-01-06', timeLabel: '18:00-21:00' },
            { id: CHOICE_B, date: '2027-01-13', timeLabel: null },
            { id: CHOICE_C, date: '2027-01-20', timeLabel: null },
          ],
        },
      ]);
    });
  });

  describe('回答の修正・削除（master）', () => {
    test('回答者ごとに「直す」「削除」を出す', () => {
      renderTools();

      const section = screen.getByRole('heading', { name: '回答の修正・削除' }).closest('section');
      if (!section) throw new Error('回答の修正・削除の欄が見つかりません');
      expect(within(section).getAllByRole('button', { name: '直す' })).toHaveLength(2);
      expect(within(section).getAllByRole('button', { name: '削除' })).toHaveLength(2);
    });

    test('回答が無ければ欄を出さない', () => {
      renderTools({ sheet: detail({ responses: [] }) });
      expect(screen.queryByRole('heading', { name: '回答の修正・削除' })).not.toBeInTheDocument();
    });

    test('「直す」でその人の回答をフォームに入れ，保存すると saveResponse に回答 ID と入力を渡す', async () => {
      const user = userEvent.setup();
      const { saveResponse } = renderTools();

      await user.click(screen.getAllByRole('button', { name: '直す' })[0]);
      expect(screen.getByText('山田太郎 さんの回答を直す')).toBeInTheDocument();
      // 山田: position 0（CHOICE_B）= ×，position 1（CHOICE_A）= ○
      expect(screen.getByRole('button', { name: '1/6(水) 18:00-21:00 参加' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: '1/13(水) 不参加' })).toHaveAttribute('aria-pressed', 'true');

      await user.click(screen.getByRole('button', { name: '1/13(水) 不参加' }));
      await user.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() =>
        expect(saveResponse).toHaveBeenCalledWith('r1', {
          name: '山田太郎',
          comment: '遅れます',
          answers: { [CHOICE_A]: 1, [CHOICE_B]: 0 },
        }),
      );
    });

    test('「削除」は確認してから deleteResponse に回答 ID を渡す', async () => {
      const user = userEvent.setup();
      const { deleteResponse } = renderTools();

      await user.click(screen.getAllByRole('button', { name: '削除' })[1]);
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('見学者 さんの回答を削除します');
      expect(deleteResponse).not.toHaveBeenCalled();

      await user.click(within(dialog).getByRole('button', { name: '削除' }));

      await waitFor(() => expect(deleteResponse).toHaveBeenCalledWith('r2'));
    });

    test('処理中は操作のボタンを押せない', () => {
      renderTools({ busy: true });

      expect(screen.getByRole('button', { name: 'URL を作り直す' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '出欠表を編集' })).toBeDisabled();
      for (const b of screen.getAllByRole('button', { name: '直す' })) expect(b).toBeDisabled();
    });
  });

  describe('部品の並びと状態', () => {
    /** 直下の子を「要素名: 見出し（無ければ文章）」で並べる（余白が子の並びで決まるため，並びを固定する） */
    function outline(container: HTMLElement): string[] {
      const root = container.firstElementChild;
      expect(root).toHaveClass('space-y-4', { exact: true });
      return [...(root?.children ?? [])].map(
        (el) => `${el.tagName.toLowerCase()}: ${el.querySelector('h2, p')?.textContent}`,
      );
    }

    const EDIT = 'section: 名前・候補（日付と時間帯）を変えられます。';
    const DIALOGS = ['dialog: 回答用 URL を作り直す', 'dialog: 回答を削除'];

    test.each([
      ['master', {}, ['section: 回答用 URL', EDIT, 'section: 回答の修正・削除', ...DIALOGS]],
      ['editor', { canManage: false }, ['section: 回答用 URL', ...DIALOGS]],
      [
        'URL も回答も無い master',
        { sheet: detail({ answerPath: null, responses: [] }) },
        ['section: 回答用 URL がまだありません。', EDIT, ...DIALOGS],
      ],
      ['URL を受け取れない viewer', { canManage: false, sheet: detail({ answerPath: null }) }, DIALOGS],
    ])('%s では欄の後ろに確認ダイアログを並べる', (_label, props, expected) => {
      const { container } = renderWithContainer(props);
      expect(outline(container)).toEqual(expected);
    });

    test('「コピーしました」は，作り直しのキャンセルでは残り，確定すると（失敗しても）「コピー」に戻る', async () => {
      const user = userEvent.setup();
      renderTools({ regenerateLink: vi.fn().mockResolvedValue(false) });
      await user.click(screen.getByRole('button', { name: 'コピー' }));

      await user.click(screen.getByRole('button', { name: 'URL を作り直す' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'キャンセル' }));
      expect(screen.getByRole('button', { name: 'コピーしました' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'URL を作り直す' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '作り直す' }));
      expect(screen.getByRole('button', { name: 'コピー' })).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    test('ほかの操作で URL が変わっただけでは「コピーしました」を戻さない', async () => {
      const user = userEvent.setup();
      const { rerenderTools } = renderWithContainer();
      await user.click(screen.getByRole('button', { name: 'コピー' }));

      rerenderTools({ sheet: detail({ answerPath: '/a/other' }) });

      expect(screen.getByRole('button', { name: 'コピーしました' })).toBeInTheDocument();
    });

    test('クリップボードが使えなければ「コピー」のままにする', async () => {
      const user = userEvent.setup();
      renderTools();
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));

      await user.click(screen.getByRole('button', { name: 'コピー' }));

      expect(screen.getByRole('button', { name: 'コピー' })).toBeInTheDocument();
    });

    test('出欠表の編集と回答の修正は同時に開け，それぞれキャンセルで閉じる', async () => {
      const user = userEvent.setup();
      renderTools();
      await user.click(screen.getByRole('button', { name: '出欠表を編集' }));
      await user.click(screen.getAllByRole('button', { name: '直す' })[0]);
      expect(screen.getByLabelText('出欠表の名前')).toBeInTheDocument();
      expect(screen.getByText('山田太郎 さんの回答を直す')).toBeInTheDocument();

      await user.click(screen.getAllByRole('button', { name: 'キャンセル' })[0]);
      expect(screen.queryByLabelText('出欠表の名前')).not.toBeInTheDocument();
      expect(screen.getByText('山田太郎 さんの回答を直す')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'キャンセル' }));
      expect(screen.queryByText('山田太郎 さんの回答を直す')).not.toBeInTheDocument();
    });

    test.each([
      [true, false],
      [false, true],
    ])('回答の保存の結果が %s なら，フォームを残すかは %s', async (saved, remains) => {
      const user = userEvent.setup();
      const saveResponse = vi.fn().mockResolvedValue(saved);
      renderTools({ saveResponse });
      await user.click(screen.getAllByRole('button', { name: '直す' })[0]);

      await user.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => expect(saveResponse).toHaveBeenCalledTimes(1));
      expect(screen.queryByText('山田太郎 さんの回答を直す') !== null).toBe(remains);
    });

    test('回答の削除をキャンセルすると削除せず，確認を閉じる', async () => {
      const user = userEvent.setup();
      const { deleteResponse } = renderTools();
      await user.click(screen.getAllByRole('button', { name: '削除' })[0]);

      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'キャンセル' }));

      expect(deleteResponse).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    test('編集中に権限・回答の有無が変わって欄が消えても，戻れば編集の続きを出す', async () => {
      const user = userEvent.setup();
      const { rerenderTools } = renderWithContainer();
      await user.click(screen.getByRole('button', { name: '出欠表を編集' }));
      await user.click(screen.getAllByRole('button', { name: '直す' })[0]);

      rerenderTools({ canManage: false });
      expect(screen.queryByLabelText('出欠表の名前')).not.toBeInTheDocument();
      expect(screen.queryByText('山田太郎 さんの回答を直す')).not.toBeInTheDocument();

      rerenderTools();
      expect(screen.getByLabelText('出欠表の名前')).toBeInTheDocument();
      expect(screen.getByText('山田太郎 さんの回答を直す')).toBeInTheDocument();
    });
  });

  describe('回答を直すフォームの選手名（Issue #301）', () => {
    const UNLISTED = /選手の一覧にない名前です/;
    const FAILED = /選手の一覧を取得できなかった/;

    /** index 番目の回答（0: 山田太郎，1: 見学者）を直すフォームを開く */
    async function openForm(index: number) {
      const user = userEvent.setup();
      const handlers = renderTools();
      await user.click(screen.getAllByRole('button', { name: '直す' })[index]);
      return { user, ...handlers };
    }

    test('選手の一覧はフォームを開いたときに初めて取得する', async () => {
      const user = userEvent.setup();
      renderTools();
      // 取得はマイクロタスクで始まるため，待ってから確かめる
      await act(async () => {});
      expect(fetchMock).not.toHaveBeenCalled();

      await user.click(screen.getAllByRole('button', { name: '直す' })[0]);

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(String(fetchMock.mock.calls[0][0])).toMatch(/^\/api\/players\?/);
    });

    test('入力した文字を含む選手名を候補に出し（同名は 1 つ），選ぶと名前に入る', async () => {
      fetchMock.mockResolvedValue(playersRes('佐藤花子', '佐藤花子', '佐藤次郎', '山田太郎'));
      const { user } = await openForm(1);
      expect(await screen.findByText(UNLISTED)).toBeInTheDocument();

      const input = screen.getByRole('combobox', { name: '名前' });
      await user.clear(input);
      await user.type(input, '佐藤');
      expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['佐藤花子', '佐藤次郎']);

      await user.click(screen.getByRole('button', { name: '佐藤花子' }));
      expect(input).toHaveValue('佐藤花子');
      expect(screen.queryByText(UNLISTED)).not.toBeInTheDocument();
    });

    test('読み込み中は一覧にない名前の案内を出さず，読み終えたら出す', async () => {
      let resolve: (res: unknown) => void = () => {};
      fetchMock.mockReturnValue(new Promise((r) => (resolve = r)));
      await openForm(1);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(screen.queryByText(UNLISTED)).not.toBeInTheDocument();
      expect(screen.queryByText(FAILED)).not.toBeInTheDocument();

      await act(async () => resolve(playersRes('山田太郎')));

      expect(screen.getByText(UNLISTED)).toBeInTheDocument();
    });

    test.each([
      ['API のエラー', () => fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })],
      ['通信エラー', () => fetchMock.mockRejectedValue(new TypeError('network'))],
    ])('取得に失敗（%s）したら理由だけを出し，回答は保存できる', async (_label, fail) => {
      fail();
      const { user, saveResponse } = await openForm(1);

      expect(await screen.findByText(FAILED)).toBeInTheDocument();
      expect(screen.queryByText(UNLISTED)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: '保存' }));
      await waitFor(() =>
        expect(saveResponse).toHaveBeenCalledWith('r2', expect.objectContaining({ name: '見学者' })),
      );
    });
  });
});

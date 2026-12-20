import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import type { AttendanceResponse, AttendanceSheetDetail } from '@/types/attendance';

import { AppAttendanceSheetTools } from './AppAttendanceSheetTools';

/**
 * 仕様（SPEC_01「アプリの出欠表」/ SPEC_02 権限表・「出欠の回答用 URL」/ Issue #274）:
 * - 回答用 URL（/a/<token>）の表示・コピー・開く: editor 以上（API が editor 以上にだけ answerPath を返す）
 * - URL を作り直す: master 以上（確認ダイアログ．前の URL は使えなくなる）
 * - 出欠表を編集（名前・候補）: master 以上
 * - 回答の修正・削除: master 以上
 */

const TOKEN = 'B'.repeat(43);
const CHOICE_A = '11111111-1111-4111-8111-111111111111';
const CHOICE_B = '22222222-2222-4222-8222-222222222222';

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
    update: vi.fn().mockResolvedValue(true),
    regenerateLink: vi.fn().mockResolvedValue(true),
    saveResponse: vi.fn().mockResolvedValue(true),
    deleteResponse: vi.fn().mockResolvedValue(true),
  };
  render(<AppAttendanceSheetTools sheet={detail()} busy={false} canManage {...handlers} {...props} />);
  return handlers;
}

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
        expect(update).toHaveBeenCalledWith('2027年1月の練習', [
          { id: CHOICE_A, date: '2027-01-06', timeLabel: '18:00-21:00' },
        ]),
      );
      await waitFor(() => expect(screen.queryByLabelText('出欠表の名前')).not.toBeInTheDocument());
    });

    test('保存に失敗したらフォームを残す', async () => {
      const user = userEvent.setup();
      renderTools({ update: vi.fn().mockResolvedValue(false) });

      await user.click(screen.getByRole('button', { name: '出欠表を編集' }));
      await user.click(screen.getByRole('button', { name: '保存' }));

      expect(screen.getByLabelText('出欠表の名前')).toBeInTheDocument();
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
});

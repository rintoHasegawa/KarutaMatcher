import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { grayTextShade } from '@/test-utils/gray-shade';
import type { AnswerInput } from '@/utils/attendance-choice';

import { AttendanceAnswerForm } from './AttendanceAnswerForm';

/**
 * 仕様（SPEC_01「アプリの出欠表」回答用ページ / SPEC_02「出欠の回答用 URL」/ Issue #274）:
 * - 名前は入力欄．入力した文字を含む選手の名前が候補に出る（ひらがな・カタカナ・全角半角・空白の違いは無視して部分一致．最大 8 件）
 *   - 入力と完全に同じ名前は候補に出さない（もう選んでいるため）
 *   - 候補を押すと名前に入る
 * - 一覧にない名前もそのまま回答できる（「選手の一覧にない名前です」と添える）
 * - 名前は必須（「名前を入力してください」）
 * - 候補ごとに ○△× を押して選ぶ．もう一度押すと外れる（未回答）
 * - 送る回答は { name, comment, answers: { <候補 ID>: 0〜3 } }
 */

const CHOICES = [
  { id: 'c1', label: '1/6(水) 18:00-21:00' },
  { id: 'c2', label: '1/13(水) 18:00-21:00' },
];

const PLAYERS = ['山田太郎', '山田花子', 'ヤマモト一郎', '佐藤次郎', '田中 三郎'];

const UNLISTED_MESSAGE = '選手の一覧にない名前です。このまま回答できます。';

function renderForm(props: Partial<Parameters<typeof AttendanceAnswerForm>[0]> = {}) {
  const onSubmit = vi.fn<(input: AnswerInput) => void>();
  const onCancel = vi.fn();
  render(
    <AttendanceAnswerForm
      choices={CHOICES}
      playerNames={PLAYERS}
      submitLabel="回答する"
      submitting={false}
      onSubmit={onSubmit}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { onSubmit, onCancel };
}

function nameInput() {
  return screen.getByRole('combobox', { name: '名前' });
}

function suggestionNames(): string[] {
  const list = screen.queryByRole('listbox', { name: '名前の候補' });
  if (!list) return [];
  return within(list)
    .getAllByRole('option')
    .map((o) => o.textContent ?? '');
}

describe('AttendanceAnswerForm', () => {
  describe('名前の入力と候補', () => {
    test('名前は選択欄ではなく入力欄で，最初は候補を出さない', async () => {
      const user = userEvent.setup();
      renderForm();

      expect(nameInput().tagName).toBe('INPUT');
      await user.click(nameInput());
      expect(suggestionNames()).toEqual([]);
    });

    test('入力した文字を含む選手の名前を候補に出す（部分一致）', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(nameInput(), '山田');

      expect(suggestionNames()).toEqual(['山田太郎', '山田花子']);
    });

    test('名前の途中の文字でも候補に出す', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(nameInput(), '次郎');

      expect(suggestionNames()).toEqual(['佐藤次郎']);
    });

    test('ひらがなで入れるとカタカナの名前も候補に出す', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(nameInput(), 'やまも');

      expect(suggestionNames()).toEqual(['ヤマモト一郎']);
    });

    test('半角カタカナで入れても全角カタカナの名前を候補に出す', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(nameInput(), 'ﾔﾏﾓﾄ');

      expect(suggestionNames()).toEqual(['ヤマモト一郎']);
    });

    test('空白の有無を無視する（「田中三郎」で「田中 三郎」が出る．逆も同じ）', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(nameInput(), '田中三');
      expect(suggestionNames()).toEqual(['田中 三郎']);

      await user.clear(nameInput());
      await user.type(nameInput(), '佐藤　次');
      expect(suggestionNames()).toEqual(['佐藤次郎']);
    });

    test('候補は最大 8 件まで', async () => {
      const user = userEvent.setup();
      const many = Array.from({ length: 12 }, (_, i) => `鈴木${i + 1}号`);
      renderForm({ playerNames: many });

      await user.type(nameInput(), '鈴木');

      expect(suggestionNames()).toHaveLength(8);
    });

    test('当たる選手がいなければ候補を出さない', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(nameInput(), '見学者');

      expect(suggestionNames()).toEqual([]);
    });

    test('入力と完全に同じ名前は候補に出さない', async () => {
      const user = userEvent.setup();
      renderForm({ playerNames: ['山田太郎', '山田太郎二世'] });

      await user.type(nameInput(), '山田太郎');

      expect(suggestionNames()).toEqual(['山田太郎二世']);
    });

    test('ひらがな・カタカナの違いだけの完全一致も候補に出さない', async () => {
      const user = userEvent.setup();
      renderForm({ playerNames: ['ヤマダ'] });

      await user.type(nameInput(), 'やまだ');

      expect(suggestionNames()).toEqual([]);
    });

    test('候補を押すと名前に入り，候補が閉じる', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(nameInput(), '花子');
      await user.click(screen.getByRole('button', { name: '山田花子' }));

      expect(nameInput()).toHaveValue('山田花子');
      expect(suggestionNames()).toEqual([]);
    });

    test('Escape で候補を閉じる', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(nameInput(), '山田');
      expect(suggestionNames()).not.toEqual([]);
      await user.keyboard('{Escape}');

      expect(suggestionNames()).toEqual([]);
    });
  });

  // 候補を押す前に閉じないよう，名前の欄から離れてから少し遅れて閉じる（150ms）．
  // 遅延のタイマーはアンマウントで止め，連続で離れたときは前のタイマーを止めてから張り直す
  describe('名前の欄から離れたときの候補の閉じ方（タイマー）', () => {
    const HIDE_DELAY_MS = 150;

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    function openSuggestions() {
      fireEvent.focus(nameInput());
      fireEvent.change(nameInput(), { target: { value: '山田' } });
      expect(suggestionNames()).not.toEqual([]);
    }

    test('離れてもすぐには閉じず，150ms 後に閉じる', () => {
      vi.useFakeTimers();
      renderForm();
      openSuggestions();

      fireEvent.blur(nameInput());
      act(() => {
        vi.advanceTimersByTime(HIDE_DELAY_MS - 1);
      });
      expect(suggestionNames()).not.toEqual([]);

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(suggestionNames()).toEqual([]);
    });

    test('離れた直後にアンマウントしても，タイマーが残らずエラーも出ない', () => {
      vi.useFakeTimers();
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { unmount } = render(
        <AttendanceAnswerForm
          choices={CHOICES}
          playerNames={PLAYERS}
          submitLabel="回答する"
          submitting={false}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
      openSuggestions();

      fireEvent.blur(nameInput());
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      unmount();

      expect(vi.getTimerCount()).toBe(0);
      expect(() => vi.advanceTimersByTime(HIDE_DELAY_MS * 2)).not.toThrow();
      expect(consoleError).not.toHaveBeenCalled();
    });

    test('続けて離れたときは前のタイマーを止め，最後に離れてから 150ms 後に閉じる', () => {
      vi.useFakeTimers();
      const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
      renderForm();
      openSuggestions();

      fireEvent.blur(nameInput());
      act(() => {
        vi.advanceTimersByTime(100);
      });
      // 戻ってきて（候補を開き直して）もう一度離れる
      fireEvent.focus(nameInput());
      fireEvent.blur(nameInput());
      expect(clearSpy).toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(1);

      // 1 回目のタイマーの時刻（最初に離れてから 150ms）を過ぎても閉じない
      act(() => {
        vi.advanceTimersByTime(HIDE_DELAY_MS - 1);
      });
      expect(suggestionNames()).not.toEqual([]);

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(suggestionNames()).toEqual([]);
    });
  });

  describe('一覧にない名前', () => {
    test('一覧にない名前には「選手の一覧にない名前です」と添える', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(nameInput(), '見学者');

      expect(screen.getByText(UNLISTED_MESSAGE)).toBeInTheDocument();
    });

    test('一覧にある名前（表記ゆれを含む）なら添えない', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(nameInput(), '田中三郎');

      expect(screen.queryByText(UNLISTED_MESSAGE)).not.toBeInTheDocument();
    });

    test('名前が空のうちは添えない', () => {
      renderForm();
      expect(screen.queryByText(UNLISTED_MESSAGE)).not.toBeInTheDocument();
    });

    test('一覧にない名前もそのまま送れる', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();

      await user.type(nameInput(), '見学者');
      await user.click(screen.getByRole('button', { name: '回答する' }));

      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit.mock.calls[0][0].name).toBe('見学者');
    });
  });

  describe('送信', () => {
    test('名前が空なら「名前を入力してください」と出して送らない', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();

      await user.click(screen.getByRole('button', { name: '回答する' }));

      expect(screen.getByRole('alert')).toHaveTextContent('名前を入力してください');
      expect(onSubmit).not.toHaveBeenCalled();
    });

    test('空白だけの名前も空として扱う', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();

      await user.type(nameInput(), '   ');
      await user.click(screen.getByRole('button', { name: '回答する' }));

      expect(screen.getByRole('alert')).toHaveTextContent('名前を入力してください');
      expect(onSubmit).not.toHaveBeenCalled();
    });

    test('名前・○△×・コメントを { name, comment, answers } で送る（前後の空白は除く）', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();

      await user.type(nameInput(), ' 山田太郎 ');
      await user.click(screen.getByRole('button', { name: '1/6(水) 18:00-21:00 参加' }));
      await user.click(screen.getByRole('button', { name: '1/13(水) 18:00-21:00 不参加' }));
      await user.type(screen.getByLabelText('コメント（任意）'), ' 遅れます ');
      await user.click(screen.getByRole('button', { name: '回答する' }));

      expect(onSubmit).toHaveBeenCalledWith({
        name: '山田太郎',
        comment: '遅れます',
        answers: { c1: 1, c2: 3 },
      });
    });

    test('コメントが空なら null で送る', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();

      await user.type(nameInput(), '山田太郎');
      await user.click(screen.getByRole('button', { name: '回答する' }));

      expect(onSubmit.mock.calls[0][0].comment).toBeNull();
    });

    test('送信中は送信ボタンを押せない', () => {
      renderForm({ submitting: true });
      expect(screen.getByRole('button', { name: '送信中...' })).toBeDisabled();
    });

    test('キャンセルを押すと onCancel を呼ぶ', async () => {
      const user = userEvent.setup();
      const { onCancel } = renderForm();

      await user.click(screen.getByRole('button', { name: 'キャンセル' }));

      expect(onCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe('○△× の選択', () => {
    test('押すと選ばれ，同じ候補の別の記号を押すと切り替わる', async () => {
      const user = userEvent.setup();
      renderForm();
      const yes = screen.getByRole('button', { name: '1/6(水) 18:00-21:00 参加' });
      const maybe = screen.getByRole('button', { name: '1/6(水) 18:00-21:00 未定' });

      await user.click(yes);
      expect(yes).toHaveAttribute('aria-pressed', 'true');
      expect(maybe).toHaveAttribute('aria-pressed', 'false');

      await user.click(maybe);
      expect(yes).toHaveAttribute('aria-pressed', 'false');
      expect(maybe).toHaveAttribute('aria-pressed', 'true');
    });

    test('もう一度押すと外れ，未回答（0）として送る', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();
      const yes = screen.getByRole('button', { name: '1/6(水) 18:00-21:00 参加' });

      await user.type(nameInput(), '山田太郎');
      await user.click(yes);
      await user.click(yes);
      expect(yes).toHaveAttribute('aria-pressed', 'false');
      await user.click(screen.getByRole('button', { name: '回答する' }));

      const answers = onSubmit.mock.calls[0][0].answers;
      expect(answers.c1 ?? 0).toBe(0);
    });

    test('候補ごとに独立して選べる', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.click(screen.getByRole('button', { name: '1/6(水) 18:00-21:00 参加' }));

      expect(screen.getByRole('button', { name: '1/13(水) 18:00-21:00 参加' })).toHaveAttribute('aria-pressed', 'false');
    });
  });

  describe('× の見分けやすさ（SPEC_01「配色」）', () => {
    test('未選択の×は読める濃さで，選ぶと文字が濃くなり背景も変わる', async () => {
      const user = userEvent.setup();
      renderForm();
      const selected = screen.getByRole('button', { name: '1/6(水) 18:00-21:00 不参加' });
      const unselected = screen.getByRole('button', { name: '1/13(水) 18:00-21:00 不参加' });

      await user.click(selected);

      // ○・△ と違い色味では見分けられないので，濃さと背景で差を付ける
      expect(grayTextShade(unselected)).toBeGreaterThanOrEqual(500);
      expect(grayTextShade(selected)).toBeGreaterThan(grayTextShade(unselected));
      expect(unselected).toHaveClass('bg-white');
      expect(selected).not.toHaveClass('bg-white');
    });
  });

  describe('既存の回答を直す', () => {
    test('最初の値（名前・○△×・コメント）を入れて出す', () => {
      renderForm({ initial: { name: '山田太郎', comment: '遅れます', answers: { c1: 2 } } });

      expect(nameInput()).toHaveValue('山田太郎');
      expect(screen.getByLabelText('コメント（任意）')).toHaveValue('遅れます');
      expect(screen.getByRole('button', { name: '1/6(水) 18:00-21:00 未定' })).toHaveAttribute('aria-pressed', 'true');
    });

    test('画面に無い候補の回答は送らない', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm({ initial: { name: '山田太郎', comment: null, answers: { c1: 1, gone: 3 } } });

      await user.click(screen.getByRole('button', { name: '回答する' }));

      expect(onSubmit).toHaveBeenCalledWith({ name: '山田太郎', comment: null, answers: { c1: 1 } });
    });

    test('選手の名前が無ければ（master の修正）一覧にない名前の案内を出さない', () => {
      renderForm({ playerNames: [], initial: { name: '見学者', comment: null, answers: {} } });
      expect(screen.queryByText(UNLISTED_MESSAGE)).not.toBeInTheDocument();
    });
  });
});

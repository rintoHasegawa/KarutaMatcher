import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { AppSheetSnapshot } from '@/utils/attendance-choice';

import { AppAttendanceSheetForm } from './AppAttendanceSheetForm';

/**
 * 仕様（SPEC_01「アプリの出欠表」/ Issue #274）:
 * - 作成: 月を選ぶと名前（「2027年1月の練習」）が入る．「候補を追加」で日付と時間帯（任意）を足す
 *   （続けて足すと前の候補の翌日・同じ時間帯が入る）
 * - 編集: 名前・候補の変更（id のある候補は変更，無い候補は追加，載っていない候補は削除）．
 *   候補を消すとその候補への回答も消える
 * - 入力の検証: 名前は必須，候補は 1 つ以上，同じ日付・時間帯の候補は重ねない．時間帯は空なら null
 * - 同時編集（Issue #415）: 編集を開いたときの内容を expected として渡す．ほかの人が先に変えていたら，
 *   入力を残したまま今の内容を取り込んで何が変わったかを出し，次の保存では取り込んだ内容を expected にする
 */

type FormProps = Parameters<typeof AppAttendanceSheetForm>[0];

function renderForm(props: Partial<FormProps> = {}) {
  const onSubmit = vi.fn<FormProps['onSubmit']>();
  const onCancel = vi.fn();
  render(
    <AppAttendanceSheetForm submitLabel="作成" submitting={false} onSubmit={onSubmit} onCancel={onCancel} {...props} />,
  );
  return { onSubmit, onCancel };
}

function monthInput() {
  return screen.getByLabelText('月');
}

function titleInput() {
  return screen.getByLabelText('出欠表の名前');
}

function dateOf(i: number) {
  return screen.getByLabelText(`候補 ${i} の日付`);
}

function timeOf(i: number) {
  return screen.getByLabelText(`候補 ${i} の時間帯`);
}

describe('AppAttendanceSheetForm', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('作成', () => {
    test('最初は今月が選ばれ，名前に「YYYY年M月の練習」が入る', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 11, 18, 12, 0, 0));
      renderForm();

      expect(monthInput()).toHaveValue('2026-12');
      expect(titleInput()).toHaveValue('2026年12月の練習');
    });

    test('月を選ぶと名前が「2027年1月の練習」に変わる', () => {
      renderForm();

      fireEvent.change(monthInput(), { target: { value: '2027-01' } });

      expect(titleInput()).toHaveValue('2027年1月の練習');
    });

    test('名前を手で変えた後は，月を変えても名前を変えない', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.clear(titleInput());
      await user.type(titleInput(), '新年の練習');
      fireEvent.change(monthInput(), { target: { value: '2027-01' } });

      expect(titleInput()).toHaveValue('新年の練習');
    });

    test('「候補を追加」で最初の候補はその月の 1 日になる', async () => {
      const user = userEvent.setup();
      renderForm();
      fireEvent.change(monthInput(), { target: { value: '2027-01' } });

      await user.click(screen.getByRole('button', { name: '候補を追加' }));

      expect(dateOf(1)).toHaveValue('2027-01-01');
      expect(timeOf(1)).toHaveValue('');
    });

    test('続けて足すと前の候補の翌日・同じ時間帯が入る', async () => {
      const user = userEvent.setup();
      renderForm();
      fireEvent.change(monthInput(), { target: { value: '2027-01' } });

      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      fireEvent.change(dateOf(1), { target: { value: '2027-01-31' } });
      await user.type(timeOf(1), '18:00-21:00');
      await user.click(screen.getByRole('button', { name: '候補を追加' }));

      // 月をまたいでも翌日になる
      expect(dateOf(2)).toHaveValue('2027-02-01');
      expect(timeOf(2)).toHaveValue('18:00-21:00');
    });

    test('候補を削除できる', async () => {
      const user = userEvent.setup();
      renderForm();
      fireEvent.change(monthInput(), { target: { value: '2027-01' } });
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      await user.click(screen.getByRole('button', { name: '候補を追加' }));

      await user.click(screen.getByRole('button', { name: '候補 1 を削除' }));

      expect(screen.queryByLabelText('候補 2 の日付')).not.toBeInTheDocument();
      expect(dateOf(1)).toHaveValue('2027-01-02');
    });

    test('候補の表示名（「1/6(水) 18:00-21:00」の形）を添える', async () => {
      const user = userEvent.setup();
      renderForm();
      fireEvent.change(monthInput(), { target: { value: '2027-01' } });
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      fireEvent.change(dateOf(1), { target: { value: '2027-01-06' } });
      await user.type(timeOf(1), '18:00-21:00');

      expect(screen.getByText('1/6(水) 18:00-21:00')).toBeInTheDocument();
    });

    test('名前と候補（id は null，時間帯は空なら null）を送る', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();
      fireEvent.change(monthInput(), { target: { value: '2027-01' } });
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      fireEvent.change(dateOf(1), { target: { value: '2027-01-06' } });
      await user.type(timeOf(1), ' 18:00-21:00 ');
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      await user.clear(timeOf(2));

      await user.click(screen.getByRole('button', { name: '作成' }));

      expect(onSubmit).toHaveBeenCalledWith({
        title: '2027年1月の練習',
        choices: [
          { id: null, date: '2027-01-06', timeLabel: '18:00-21:00' },
          { id: null, date: '2027-01-07', timeLabel: null },
        ],
      });
    });
  });

  describe('入力の検証', () => {
    test('候補が無ければ「候補（日付）を 1 つ以上追加してください」と出して送らない', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();

      await user.click(screen.getByRole('button', { name: '作成' }));

      expect(screen.getByRole('alert')).toHaveTextContent('候補（日付）を 1 つ以上追加してください');
      expect(onSubmit).not.toHaveBeenCalled();
    });

    test('名前が空なら「出欠表の名前を入力してください」と出して送らない', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      await user.clear(titleInput());

      await user.click(screen.getByRole('button', { name: '作成' }));

      expect(screen.getByRole('alert')).toHaveTextContent('出欠表の名前を入力してください');
      expect(onSubmit).not.toHaveBeenCalled();
    });

    test('同じ日付・時間帯の候補が重なれば送らない', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();
      fireEvent.change(monthInput(), { target: { value: '2027-01' } });
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      fireEvent.change(dateOf(2), { target: { value: '2027-01-01' } });

      await user.click(screen.getByRole('button', { name: '作成' }));

      expect(screen.getByRole('alert')).toHaveTextContent('同じ日付・時間帯の候補が重なっています');
      expect(onSubmit).not.toHaveBeenCalled();
    });

    test('同じ日付でも時間帯が違えば送れる', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();
      fireEvent.change(monthInput(), { target: { value: '2027-01' } });
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      await user.type(timeOf(1), '13:00-17:00');
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      fireEvent.change(dateOf(2), { target: { value: '2027-01-01' } });
      await user.clear(timeOf(2));
      await user.type(timeOf(2), '18:00-21:00');

      await user.click(screen.getByRole('button', { name: '作成' }));

      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    test('日付が空の候補があれば送らない', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm();
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      fireEvent.change(dateOf(1), { target: { value: '' } });

      await user.click(screen.getByRole('button', { name: '作成' }));

      expect(screen.getByRole('alert')).toHaveTextContent('候補の日付・時間帯が正しくありません');
      expect(onSubmit).not.toHaveBeenCalled();
    });

    test('保存中は送信ボタンを押せない', () => {
      renderForm({ submitting: true });
      expect(screen.getByRole('button', { name: '保存中...' })).toBeDisabled();
    });
  });

  describe('編集', () => {
    const initial: AppSheetSnapshot = {
      title: '1月の練習',
      choices: [
        { id: '11111111-1111-4111-8111-111111111111', date: '2027-01-06', timeLabel: '18:00-21:00' },
        { id: '22222222-2222-4222-8222-222222222222', date: '2027-01-13', timeLabel: null },
      ],
    };

    test('今の名前・候補を入れて出し，月は最初の候補の月になる', () => {
      renderForm({ initial });

      expect(titleInput()).toHaveValue('1月の練習');
      expect(monthInput()).toHaveValue('2027-01');
      expect(dateOf(1)).toHaveValue('2027-01-06');
      expect(timeOf(1)).toHaveValue('18:00-21:00');
      expect(dateOf(2)).toHaveValue('2027-01-13');
    });

    test('候補を消すとその候補への回答も消える旨を出す', () => {
      renderForm({ initial });
      expect(screen.getByText(/候補を削除すると、その候補への回答も消えます/)).toBeInTheDocument();
    });

    test('月を変えても名前は変えない', () => {
      renderForm({ initial });
      fireEvent.change(monthInput(), { target: { value: '2027-02' } });
      expect(titleInput()).toHaveValue('1月の練習');
    });

    test('変更・削除・追加を，id のある候補・載せない候補・id の無い候補で送る', async () => {
      const user = userEvent.setup();
      const { onSubmit } = renderForm({ initial, submitLabel: '保存' });

      await user.clear(timeOf(1));
      await user.type(timeOf(1), '13:00-17:00');
      await user.click(screen.getByRole('button', { name: '候補 2 を削除' }));
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      await user.click(screen.getByRole('button', { name: '保存' }));

      expect(onSubmit).toHaveBeenCalledWith(
        {
          title: '1月の練習',
          choices: [
            { id: '11111111-1111-4111-8111-111111111111', date: '2027-01-06', timeLabel: '13:00-17:00' },
            { id: null, date: '2027-01-07', timeLabel: '13:00-17:00' },
          ],
        },
        initial,
      );
    });

    test('キャンセルを押すと onCancel を呼ぶ', async () => {
      const user = userEvent.setup();
      const { onCancel } = renderForm({ initial });

      await user.click(screen.getByRole('button', { name: 'キャンセル' }));

      expect(onCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe('編集中にほかの人が先に変えていたとき（Issue #415）', () => {
    const A = '11111111-1111-4111-8111-111111111111';
    const B = '22222222-2222-4222-8222-222222222222';
    const C = '33333333-3333-4333-8333-333333333333';
    const D = '44444444-4444-4444-8444-444444444444';
    const base: AppSheetSnapshot = {
      title: '1月の練習',
      choices: [
        { id: A, date: '2027-01-06', timeLabel: '18:00-21:00' },
        { id: B, date: '2027-01-13', timeLabel: null },
      ],
    };
    const withC: AppSheetSnapshot = {
      ...base,
      choices: [...base.choices, { id: C, date: '2027-01-20', timeLabel: '夜' }],
    };

    function save(user: ReturnType<typeof userEvent.setup>) {
      return user.click(screen.getByRole('button', { name: '保存' }));
    }

    test('入力を残したままほかの人の候補を加え，何が変わったかを出す', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn<FormProps['onSubmit']>().mockResolvedValue(withC);
      renderForm({ initial: base, submitLabel: '保存', onSubmit });
      await user.clear(titleInput());
      await user.type(titleInput(), '自分の名前');
      await user.type(timeOf(2), '午前');

      await save(user);

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('ほかの人が先に変更していたため、保存しませんでした');
      expect(alert).toHaveTextContent('「1/20(水) 夜」が追加されています');
      expect(titleInput()).toHaveValue('自分の名前');
      expect(timeOf(2)).toHaveValue('午前');
      expect(dateOf(3)).toHaveValue('2027-01-20');
      expect(timeOf(3)).toHaveValue('夜');
    });

    test('もう一度保存すると，取り込んだ内容を expected にしてほかの人の候補も送り，知らせを消す', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn<FormProps['onSubmit']>().mockResolvedValueOnce(withC).mockResolvedValue(null);
      renderForm({ initial: base, submitLabel: '保存', onSubmit });
      await user.type(timeOf(2), '午前');
      await save(user);
      await screen.findByRole('alert');

      await save(user);

      expect(onSubmit).toHaveBeenCalledTimes(2);
      expect(onSubmit.mock.calls[0][1]).toEqual(base);
      expect(onSubmit.mock.calls[1]).toEqual([
        {
          title: '1月の練習',
          choices: [
            { id: A, date: '2027-01-06', timeLabel: '18:00-21:00' },
            { id: B, date: '2027-01-13', timeLabel: '午前' },
            { id: C, date: '2027-01-20', timeLabel: '夜' },
          ],
        },
        withC,
      ]);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    test('続けて 2 回ぶつかったら，2 回目に変わった分だけを知らせ，3 回目は 2 回目の内容を expected にする', async () => {
      const user = userEvent.setup();
      const second: AppSheetSnapshot = {
        title: '新年の練習',
        choices: [base.choices[0], withC.choices[2], { id: D, date: '2027-01-27', timeLabel: null }],
      };
      const onSubmit = vi
        .fn<FormProps['onSubmit']>()
        .mockResolvedValueOnce(withC)
        .mockResolvedValueOnce(second)
        .mockResolvedValue(null);
      renderForm({ initial: base, submitLabel: '保存', onSubmit });
      await user.clear(timeOf(1));
      await user.type(timeOf(1), '自分の時間');

      await save(user);
      await screen.findByText(/「1\/20\(水\) 夜」が追加/);
      await save(user);

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('「1/27(水)」が追加されています');
      expect(alert).toHaveTextContent('「1/13(水)」が削除されています');
      expect(alert).toHaveTextContent('「新年の練習」に変更されています');
      expect(alert).not.toHaveTextContent('1/20(水)');

      await save(user);
      expect(onSubmit.mock.calls[1][1]).toEqual(withC);
      expect(onSubmit.mock.calls[2]).toEqual([
        {
          title: '新年の練習',
          choices: [
            { id: A, date: '2027-01-06', timeLabel: '自分の時間' },
            { id: C, date: '2027-01-20', timeLabel: '夜' },
            { id: D, date: '2027-01-27', timeLabel: null },
          ],
        },
        second,
      ]);
    });

    test('今の内容を受け取れなかったら，入力も expected もそのままにする', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn<FormProps['onSubmit']>().mockResolvedValue(null);
      renderForm({ initial: base, submitLabel: '保存', onSubmit });
      await user.type(timeOf(2), '午前');

      await save(user);
      await save(user);

      expect(timeOf(2)).toHaveValue('午前');
      expect(onSubmit).toHaveBeenCalledTimes(2);
      expect(onSubmit.mock.calls[1]).toEqual(onSubmit.mock.calls[0]);
      expect(onSubmit.mock.calls[1][1]).toEqual(base);
    });

    test('表示中の出欠表が新しくなっても，expected はフォームを開いたときのまま', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn<FormProps['onSubmit']>();
      const props = { submitLabel: '保存', submitting: false, onSubmit };
      const { rerender } = render(<AppAttendanceSheetForm {...props} initial={base} />);

      rerender(<AppAttendanceSheetForm {...props} initial={withC} />);
      await save(user);

      expect(onSubmit).toHaveBeenCalledWith(base, base);
    });

    test('送信中に変えた入力も残す', async () => {
      const user = userEvent.setup();
      let respond: (latest: AppSheetSnapshot) => void = () => {};
      const onSubmit = vi.fn<FormProps['onSubmit']>(() => new Promise<AppSheetSnapshot>((r) => (respond = r)));
      renderForm({ initial: base, submitLabel: '保存', onSubmit });

      await save(user);
      await user.type(timeOf(2), '午前');
      await act(async () => respond(withC));

      expect(timeOf(2)).toHaveValue('午前');
      expect(dateOf(3)).toHaveValue('2027-01-20');
    });

    test('前の月の候補が加わったら「月」の欄をその月に合わせる（そのまま保存できる）', async () => {
      const user = userEvent.setup();
      const latest: AppSheetSnapshot = {
        ...base,
        choices: [{ id: C, date: '2026-12-23', timeLabel: null }, ...base.choices],
      };
      const onSubmit = vi.fn<FormProps['onSubmit']>().mockResolvedValueOnce(latest).mockResolvedValue(null);
      renderForm({ initial: base, submitLabel: '保存', onSubmit });

      await save(user);
      await screen.findByRole('alert');

      expect(monthInput()).toHaveValue('2026-12');
      expect(titleInput()).toHaveValue('1月の練習');
      expect(dateOf(3)).toHaveValue('2026-12-23');
      expect(dateOf(3)).toBeValid();
    });

    test('後の月の候補が加わっても「月」の欄は変えない', async () => {
      const user = userEvent.setup();
      const latest: AppSheetSnapshot = {
        ...base,
        choices: [...base.choices, { id: C, date: '2027-02-03', timeLabel: null }],
      };
      renderForm({ initial: base, submitLabel: '保存', onSubmit: vi.fn<FormProps['onSubmit']>().mockResolvedValue(latest) });

      await save(user);
      await screen.findByRole('alert');

      expect(monthInput()).toHaveValue('2027-01');
    });
  });
});

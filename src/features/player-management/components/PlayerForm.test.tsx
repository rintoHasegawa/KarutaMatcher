import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import type { PlayerFormData } from '../hooks/use-player-form';

import { PlayerForm } from './PlayerForm';

const defaultFormData: PlayerFormData = {
  name: '',
  nameKana: '',
  rank: 'C',
  gradeOptionId: '',
  isGuest: false,
  isActive: true,
  guestOrgName: '',
};

const gradeOptions = [
  { id: 'g1', template_id: 't1', label: '小学生', sort_order: 1 },
  { id: 'g2', template_id: 't1', label: '中高生', sort_order: 2 },
  { id: 'g3', template_id: 't1', label: '大学生', sort_order: 3 },
];

function renderForm(overrides?: Partial<Parameters<typeof PlayerForm>[0]>) {
  const props = {
    formData: defaultFormData,
    errors: {},
    gradeOptions,
    submitting: false,
    submitLabel: '登録',
    onSubmit: vi.fn((e: React.FormEvent) => e.preventDefault()),
    onCancel: vi.fn(),
    onFieldChange: vi.fn(),
    ...overrides,
  };
  return { ...render(<PlayerForm {...props} />), props };
}

describe('PlayerForm', () => {
  test('フォームフィールドが表示される', () => {
    renderForm();

    expect(screen.getByLabelText('名前')).toBeInTheDocument();
    expect(screen.getByLabelText('級')).toBeInTheDocument();
    expect(screen.getByLabelText('区分')).toBeInTheDocument();
    expect(screen.getByLabelText('ゲスト選手')).toBeInTheDocument();
    expect(screen.getByText('登録')).toBeInTheDocument();
    expect(screen.getByText('キャンセル')).toBeInTheDocument();
  });

  test('名前を入力すると onFieldChange が呼ばれる', async () => {
    const user = userEvent.setup();
    const { props } = renderForm();

    await user.type(screen.getByLabelText('名前'), '山田');

    expect(props.onFieldChange).toHaveBeenCalledWith('name', '山');
  });

  test('ゲスト選手にチェックすると所属かるた会名フィールドが表示される', () => {
    renderForm({ formData: { ...defaultFormData, isGuest: true } });

    expect(screen.getByLabelText('所属かるた会名')).toBeInTheDocument();
  });

  test('ゲストでない場合は所属かるた会名フィールドが非表示', () => {
    renderForm();

    expect(screen.queryByLabelText('所属かるた会名')).not.toBeInTheDocument();
  });

  test('エラーメッセージを表示する', () => {
    renderForm({ errors: { name: '名前を入力してください' } });

    expect(screen.getByText('名前を入力してください')).toBeInTheDocument();
  });

  test('送信中はボタンが無効になる', () => {
    renderForm({ submitting: true });

    expect(screen.getByText('保存中...')).toBeDisabled();
  });

  test('キャンセルボタンをクリックすると onCancel が呼ばれる', async () => {
    const user = userEvent.setup();
    const { props } = renderForm();

    await user.click(screen.getByText('キャンセル'));
    expect(props.onCancel).toHaveBeenCalled();
  });

  test('区分選択肢が表示される', () => {
    renderForm();

    expect(screen.getByText('小学生')).toBeInTheDocument();
    expect(screen.getByText('中高生')).toBeInTheDocument();
    expect(screen.getByText('大学生')).toBeInTheDocument();
  });

  // 仕様（SPEC_01「選手管理 > 送信失敗の表示」）: 送信失敗時はフォーム内にエラーメッセージを表示する
  test('submitError を渡すとフォーム内にエラーメッセージ（alert）を表示する', () => {
    const { container } = renderForm({ submitError: '選手の登録に失敗しました' });

    const form = container.querySelector('form')!;
    const alert = within(form).getByRole('alert');
    expect(alert).toHaveTextContent('選手の登録に失敗しました');
  });

  test.each([
    ['null', null],
    ['未指定', undefined],
  ])('submitError が %s ならエラーメッセージを表示しない', (_label, submitError) => {
    const { container } = renderForm({ submitError });

    const form = container.querySelector('form')!;
    expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
  });

  test('エラーメッセージ表示中も送信ボタンは押せる（再送信できる）', async () => {
    const user = userEvent.setup();
    const { props } = renderForm({
      formData: { ...defaultFormData, name: '山田', nameKana: 'ヤマダ' },
      submitError: '選手の登録に失敗しました',
    });

    const button = screen.getByRole('button', { name: '登録' });
    expect(button).toBeEnabled();
    await user.click(button);
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
  });
});

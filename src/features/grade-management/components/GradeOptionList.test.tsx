import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, test, vi } from 'vitest';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
});

import { GradeOptionList } from './GradeOptionList';

const defaultOptions = [
  { id: 'o1', label: '社会人', sort_order: 1 },
  { id: 'o2', label: '大学生', sort_order: 2 },
  { id: 'o3', label: '高校生', sort_order: 3 },
];

const defaultProps = {
  options: defaultOptions,
  onAdd: vi.fn().mockResolvedValue(true),
  onUpdate: vi.fn().mockResolvedValue(true),
  onDelete: vi.fn().mockResolvedValue(true),
  onReorder: vi.fn().mockResolvedValue(true),
};

describe('GradeOptionList', () => {
  test('全選択肢が表示される', () => {
    render(<GradeOptionList {...defaultProps} />);

    expect(screen.getByText('社会人')).toBeInTheDocument();
    expect(screen.getByText('大学生')).toBeInTheDocument();
    expect(screen.getByText('高校生')).toBeInTheDocument();
  });

  test('空の場合はメッセージが表示される', () => {
    render(<GradeOptionList {...defaultProps} options={[]} />);

    expect(screen.getByText('区分が設定されていません')).toBeInTheDocument();
  });

  test('追加フォームで新しい区分を追加できる', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn().mockResolvedValue(true);

    render(<GradeOptionList {...defaultProps} onAdd={onAdd} />);

    await user.type(screen.getByPlaceholderText('新しい区分名'), '中学生');
    await user.click(screen.getByText('追加'));

    expect(onAdd).toHaveBeenCalledWith('中学生');
  });

  test('編集ボタンで編集モードに切り替わる', async () => {
    const user = userEvent.setup();

    render(<GradeOptionList {...defaultProps} />);

    const editButtons = screen.getAllByText('編集');
    await user.click(editButtons[0]);

    expect(screen.getByDisplayValue('社会人')).toBeInTheDocument();
    expect(screen.getByText('保存')).toBeInTheDocument();
    expect(screen.getByText('取消')).toBeInTheDocument();
  });

  test('編集を保存すると onUpdate が呼ばれる', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn().mockResolvedValue(true);

    render(<GradeOptionList {...defaultProps} onUpdate={onUpdate} />);

    const editButtons = screen.getAllByText('編集');
    await user.click(editButtons[0]);
    const editInput = screen.getByDisplayValue('社会人');
    await user.clear(editInput);
    await user.type(editInput, 'シニア');
    await user.click(screen.getByText('保存'));

    expect(onUpdate).toHaveBeenCalledWith('o1', 'シニア');
  });

  test('削除ボタンで確認ダイアログが表示される', async () => {
    const user = userEvent.setup();

    render(<GradeOptionList {...defaultProps} />);

    const deleteButtons = screen.getAllByText('削除');
    await user.click(deleteButtons[0]);

    expect(screen.getByText('区分の削除')).toBeInTheDocument();
  });

  test('上へ移動ボタンで onReorder が呼ばれる', async () => {
    const user = userEvent.setup();
    const onReorder = vi.fn().mockResolvedValue(true);

    render(<GradeOptionList {...defaultProps} onReorder={onReorder} />);

    const upButtons = screen.getAllByLabelText('上へ移動');
    // 2番目の項目（大学生）を上に
    await user.click(upButtons[1]);

    expect(onReorder).toHaveBeenCalledWith(['o2', 'o1', 'o3']);
  });

  test('下へ移動ボタンで onReorder が呼ばれる', async () => {
    const user = userEvent.setup();
    const onReorder = vi.fn().mockResolvedValue(true);

    render(<GradeOptionList {...defaultProps} onReorder={onReorder} />);

    const downButtons = screen.getAllByLabelText('下へ移動');
    // 1番目の項目（社会人）を下に
    await user.click(downButtons[0]);

    expect(onReorder).toHaveBeenCalledWith(['o2', 'o1', 'o3']);
  });
});

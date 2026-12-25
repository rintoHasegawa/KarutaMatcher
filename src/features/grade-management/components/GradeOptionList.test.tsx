import { act, render, screen } from '@testing-library/react';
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

  test.each([
    ['一覧があるとき', defaultOptions],
    ['一覧が空のとき', []],
  ])('追加に失敗したら入力が残り，そのままもう一度追加でき，成功したら消える（%s）', async (_label, options) => {
    const user = userEvent.setup();
    const onAdd = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<GradeOptionList {...defaultProps} options={options} onAdd={onAdd} />);
    const input = screen.getByPlaceholderText('新しい区分名');

    await user.type(input, '中学生');
    await user.click(screen.getByRole('button', { name: '追加' }));

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue('中学生');
    expect(screen.getByRole('button', { name: '追加' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: '追加' }));

    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(onAdd).toHaveBeenLastCalledWith('中学生');
    expect(input).toHaveValue('');
  });

  test('追加の送信中に Enter を続けて押しても，二重に送らない', async () => {
    const user = userEvent.setup();
    let finish: (ok: boolean) => void = () => {};
    const onAdd = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    render(<GradeOptionList {...defaultProps} onAdd={onAdd} />);
    const input = screen.getByPlaceholderText('新しい区分名');

    await user.type(input, '中学生{Enter}{Enter}');
    expect(onAdd).toHaveBeenCalledTimes(1);

    // 送信が終わったら，次の区分を Enter で追加できる
    await act(async () => finish(true));
    expect(input).toHaveValue('');
    await user.type(input, '小学生{Enter}');
    expect(onAdd).toHaveBeenLastCalledWith('小学生');
    expect(onAdd).toHaveBeenCalledTimes(2);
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

  test('ドラッグハンドルが表示される', () => {
    render(<GradeOptionList {...defaultProps} />);

    const handles = screen.getAllByText('⠿');
    expect(handles).toHaveLength(3);
  });

  test('各アイテムが draggable 属性を持つ', () => {
    render(<GradeOptionList {...defaultProps} />);

    const items = screen.getAllByText('⠿').map((h) => h.closest('[draggable]'));
    expect(items).toHaveLength(3);
    items.forEach((item) => {
      expect(item).toHaveAttribute('draggable', 'true');
    });
  });
});

describe('GradeOptionList（readOnly: viewer 向け表示のみ）', () => {
  test('ラベルは全件表示される', () => {
    render(<GradeOptionList {...defaultProps} readOnly />);

    expect(screen.getByText('社会人')).toBeInTheDocument();
    expect(screen.getByText('大学生')).toBeInTheDocument();
    expect(screen.getByText('高校生')).toBeInTheDocument();
  });

  test('「編集」「削除」ボタンが表示されない', () => {
    render(<GradeOptionList {...defaultProps} readOnly />);

    expect(screen.queryByRole('button', { name: '編集' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '削除' })).not.toBeInTheDocument();
  });

  test('一覧があるとき追加フォームが表示されない', () => {
    render(<GradeOptionList {...defaultProps} readOnly />);

    expect(screen.queryByPlaceholderText('新しい区分名')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '追加' })).not.toBeInTheDocument();
  });

  test('一覧が空のときも追加フォームが表示されない（空メッセージは表示される）', () => {
    render(<GradeOptionList {...defaultProps} options={[]} readOnly />);

    expect(screen.getByText('区分が設定されていません')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('新しい区分名')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '追加' })).not.toBeInTheDocument();
  });

  test('ドラッグハンドルが表示されない', () => {
    render(<GradeOptionList {...defaultProps} readOnly />);

    expect(screen.queryByText('⠿')).not.toBeInTheDocument();
  });

  test('各行はドラッグできず，cursor-grab も付かない', () => {
    const { container } = render(<GradeOptionList {...defaultProps} readOnly />);

    defaultOptions.forEach((option) => {
      const row = container.querySelector(`[data-id="${option.id}"]`);
      expect(row).not.toBeNull();
      expect(row).toHaveAttribute('draggable', 'false');
      expect(row).not.toHaveClass('cursor-grab');
    });
    expect(container.querySelector('[draggable="true"]')).toBeNull();
    expect(container.querySelector('.cursor-grab')).toBeNull();
  });

  test('readOnly=false を明示すると従来どおり操作が表示される', () => {
    const { container } = render(<GradeOptionList {...defaultProps} readOnly={false} />);

    expect(screen.getAllByRole('button', { name: '編集' })).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: '削除' })).toHaveLength(3);
    expect(screen.getByPlaceholderText('新しい区分名')).toBeInTheDocument();
    expect(screen.getAllByText('⠿')).toHaveLength(3);
    defaultOptions.forEach((option) => {
      const row = container.querySelector(`[data-id="${option.id}"]`);
      expect(row).toHaveAttribute('draggable', 'true');
      expect(row).toHaveClass('cursor-grab');
    });
  });

  test('readOnly 未指定（既定）でも空一覧で追加フォームが表示される', () => {
    render(<GradeOptionList {...defaultProps} options={[]} />);

    expect(screen.getByPlaceholderText('新しい区分名')).toBeInTheDocument();
  });
});

import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, test, vi } from 'vitest';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
});

import { GradeTemplateSelector } from './GradeTemplateSelector';

describe('GradeTemplateSelector', () => {
  test('3つのテンプレートカードが表示される', () => {
    render(
      <GradeTemplateSelector hasExisting={false} onSelect={vi.fn()} />,
    );

    expect(screen.getByText('かるた会用')).toBeInTheDocument();
    expect(screen.getByText('中高生用')).toBeInTheDocument();
    expect(screen.getByText('大学生用')).toBeInTheDocument();
  });

  test('各テンプレートのプレビュー選択肢が表示される', () => {
    render(
      <GradeTemplateSelector hasExisting={false} onSelect={vi.fn()} />,
    );

    expect(screen.getByText('社会人')).toBeInTheDocument();
    expect(screen.getByText('高3')).toBeInTheDocument();
    expect(screen.getByText('院生')).toBeInTheDocument();
  });

  test('既存テンプレートがない場合、クリックで直接 onSelect が呼ばれる', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn().mockResolvedValue(true);

    render(
      <GradeTemplateSelector hasExisting={false} onSelect={onSelect} />,
    );

    await user.click(screen.getByText('かるた会用'));
    expect(onSelect).toHaveBeenCalledWith('karuta-kai');
  });

  test('既存テンプレートがある場合、確認ダイアログが表示される', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn().mockResolvedValue(true);

    render(
      <GradeTemplateSelector hasExisting={true} onSelect={onSelect} />,
    );

    await user.click(screen.getByText('中高生用'));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText('テンプレートの変更')).toBeInTheDocument();
  });

  test('確認ダイアログで変更するを選ぶと onSelect が呼ばれる', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn().mockResolvedValue(true);

    render(
      <GradeTemplateSelector hasExisting={true} onSelect={onSelect} />,
    );

    await user.click(screen.getByText('大学生用'));
    await user.click(screen.getByText('変更する'));
    expect(onSelect).toHaveBeenCalledWith('daigakusei');
  });

  test('onSkip が渡された場合「戻る」ボタンが表示される', () => {
    render(
      <GradeTemplateSelector hasExisting={false} onSelect={vi.fn()} onSkip={vi.fn()} />,
    );

    expect(screen.getByText('戻る')).toBeInTheDocument();
  });

  test('onSkip が渡されない場合「戻る」ボタンは表示されない', () => {
    render(
      <GradeTemplateSelector hasExisting={false} onSelect={vi.fn()} />,
    );

    expect(screen.queryByText('戻る')).not.toBeInTheDocument();
  });

  test.each([false, true])('適用に失敗したら，カードと「戻る」をまた押せる（既存テンプレート: %s）', async (hasExisting) => {
    const user = userEvent.setup();
    let finish: (ok: boolean) => void = () => {};
    const onSelect = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));

    render(<GradeTemplateSelector hasExisting={hasExisting} onSelect={onSelect} onSkip={vi.fn()} />);

    await user.click(screen.getByText('大学生用'));
    if (hasExisting) await user.click(screen.getByText('変更する'));
    expect(screen.getByText('戻る')).toBeDisabled();

    await act(async () => finish(false));
    expect(screen.getByText('戻る')).toBeEnabled();
    expect(screen.getByText('大学生用').closest('button')).toBeEnabled();
  });
});

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { TeamPairActions } from './TeamPairActions';

function setup(props: Partial<React.ComponentProps<typeof TeamPairActions>> = {}) {
  const onSwapSides = vi.fn();
  const onRemove = vi.fn();
  const onParentClick = vi.fn();
  render(
    <div onClick={onParentClick}>
      <TeamPairActions layout="inline" disabled={false} onSwapSides={onSwapSides} onRemove={onRemove} {...props} />
    </div>,
  );
  return { onSwapSides, onRemove, onParentClick };
}

describe('TeamPairActions', () => {
  test('「左右を入れ替え」「団体戦から外す」でそれぞれの操作を呼ぶ', async () => {
    const { onSwapSides, onRemove } = setup();
    await userEvent.click(screen.getByRole('button', { name: '左右を入れ替え' }));
    expect(onSwapSides).toHaveBeenCalledTimes(1);
    expect(onRemove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '団体戦から外す' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  test('stopPropagation を付けるとクリックが親に伝わらない（対戦決定画面のカードの選択を起こさない）', async () => {
    const { onSwapSides, onRemove, onParentClick } = setup({ stopPropagation: true });
    await userEvent.click(screen.getByRole('button', { name: '左右を入れ替え' }));
    await userEvent.click(screen.getByRole('button', { name: '団体戦から外す' }));
    expect(onSwapSides).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onParentClick).not.toHaveBeenCalled();
  });

  test('stopPropagation を付けなければクリックは親にも伝わる（試合の編集画面の従来の動き）', async () => {
    const { onParentClick } = setup();
    await userEvent.click(screen.getByRole('button', { name: '左右を入れ替え' }));
    expect(onParentClick).toHaveBeenCalledTimes(1);
  });

  test('disabled のときは押せない', async () => {
    const { onSwapSides, onRemove } = setup({ disabled: true });
    expect(screen.getByRole('button', { name: '左右を入れ替え' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '団体戦から外す' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '左右を入れ替え' }));
    expect(onSwapSides).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });

  test('stacked はカードの横に縦に積み，inline は横に並べる（両画面の従来の見た目のクラス）', () => {
    const { unmount } = render(
      <TeamPairActions layout="stacked" disabled={false} onSwapSides={vi.fn()} onRemove={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: '左右を入れ替え' }).parentElement).toHaveClass('flex-col', 'shrink-0');
    expect(screen.getByRole('button', { name: '左右を入れ替え' })).toHaveClass('px-1.5');
    unmount();
    render(<TeamPairActions layout="inline" disabled={false} onSwapSides={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getByRole('button', { name: '団体戦から外す' }).parentElement).toHaveClass('flex-wrap');
    expect(screen.getByRole('button', { name: '団体戦から外す' })).toHaveClass('px-2');
  });
});

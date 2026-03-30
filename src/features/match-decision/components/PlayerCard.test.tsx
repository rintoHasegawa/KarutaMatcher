import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PlayerCard } from './PlayerCard';

describe('PlayerCard', () => {
  const defaultProps = {
    id: 'p1',
    name: '山田太郎',
    rank: 'A',
    selected: false,
    onToggle: vi.fn(),
  };

  test('選手名と級が表示される', () => {
    render(<PlayerCard {...defaultProps} />);
    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.getByText('A級')).toBeInTheDocument();
  });

  test('選択状態でスタイルが変わる', () => {
    const { rerender } = render(<PlayerCard {...defaultProps} selected={false} />);
    const button = screen.getByRole('button');
    expect(button.className).toContain('border-gray-200');

    rerender(<PlayerCard {...defaultProps} selected={true} />);
    expect(button.className).toContain('border-blue-500');
  });

  test('クリックで onToggle が呼ばれる', async () => {
    const onToggle = vi.fn();
    render(<PlayerCard {...defaultProps} onToggle={onToggle} />);
    await userEvent.click(screen.getByRole('button'));
    expect(onToggle).toHaveBeenCalledWith('p1');
  });
});

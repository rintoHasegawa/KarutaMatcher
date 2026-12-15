import { describe, test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import { DeletedBadge } from './DeletedBadge';

// 仕様（SPEC_01「対戦履歴閲覧」）: 削除済みの表記は括弧を半角にし，一覧・編集ページ・統計画面で揃える
describe('DeletedBadge', () => {
  test('半角括弧の「(削除済み)」をグレーで表示する', () => {
    render(<DeletedBadge />);

    const badge = screen.getByText('(削除済み)');
    expect(badge.className).toContain('text-gray-400');
    expect(screen.queryByText('（削除済み）')).not.toBeInTheDocument();
  });
});

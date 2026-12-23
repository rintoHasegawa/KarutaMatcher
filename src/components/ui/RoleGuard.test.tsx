import { screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';

import { RoleGuard } from './RoleGuard';

describe('RoleGuard', () => {
  test.each(['admin', 'master', 'editor'] as const)('許可されたロール（%s）には children だけを表示する', (role) => {
    renderWithAuth(
      <RoleGuard roles={['admin', 'master', 'editor']} fallback={<span>代わりの表示</span>}>
        <span>中身</span>
      </RoleGuard>,
      { session: { role } },
    );

    expect(screen.getByText('中身')).toBeInTheDocument();
    expect(screen.queryByText('代わりの表示')).not.toBeInTheDocument();
  });

  test('許可されないロールには fallback だけを表示する', () => {
    renderWithAuth(
      <RoleGuard roles={['admin', 'master', 'editor']} fallback={<span>代わりの表示</span>}>
        <span>中身</span>
      </RoleGuard>,
      { session: { role: 'viewer' } },
    );

    expect(screen.getByText('代わりの表示')).toBeInTheDocument();
    expect(screen.queryByText('中身')).not.toBeInTheDocument();
  });

  test('fallback を省略すると，許可されないロールには何も表示しない', () => {
    const { container } = renderWithAuth(
      <RoleGuard roles={['admin', 'master']}>
        <span>中身</span>
      </RoleGuard>,
      { session: { role: 'editor' } },
    );

    expect(container).toBeEmptyDOMElement();
  });
});

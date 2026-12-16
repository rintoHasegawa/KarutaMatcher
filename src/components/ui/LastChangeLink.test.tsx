import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { LastChangeLink } from './LastChangeLink';

const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const WITH_HISTORY = '11111111-1111-4111-8111-00000000aa01';
const WITHOUT_HISTORY = '11111111-1111-4111-8111-00000000aa02';

const fetchMock = vi.fn(async () =>
  new Response(
    JSON.stringify({
      // 日本時間 2026-12-16 09:00
      latest: { [WITH_HISTORY]: { userId: U1, actorType: 'user', createdAt: '2026-12-16T00:00:00Z' } },
      users: { [U1]: '山田さん' },
    }),
    { status: 200 },
  ),
);

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LastChangeLink', () => {
  test('「最終変更: 名前 M/D」を出し，その行だけの変更履歴へリンクする', async () => {
    renderWithAuth(<LastChangeLink table="matches" recordId={WITH_HISTORY} />, { session: { orgId: 'org-x' } });

    const link = await screen.findByRole('link', { name: /最終変更: 山田さん 12\/16/ });
    expect(link).toHaveAttribute('href', `/o/org-x/change-history?table=matches&record=${WITH_HISTORY}`);
    expect(link).toHaveAttribute('title', expect.stringContaining('2026/12/16 09:00'));
  });

  test('変更履歴が無い行には何も出さない', async () => {
    const { container } = renderWithAuth(<LastChangeLink table="matches" recordId={WITHOUT_HISTORY} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    expect(container).toBeEmptyDOMElement();
  });
});

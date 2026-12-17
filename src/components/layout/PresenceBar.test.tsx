import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { PresenceMeta } from '@/contexts/realtime-context';

let members: PresenceMeta[] = [];
let pathname = '/o/org1/players';

vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
}));

vi.mock('@/contexts/realtime-context', () => ({
  useRealtime: () => ({
    status: 'connected',
    members,
    updatePresence: () => {},
    subscribeDbChanges: () => () => {},
    selfUserId: 'me',
  }),
}));

import { PresenceBar } from './PresenceBar';

beforeEach(() => {
  members = [];
  pathname = '/o/org1/players';
});

describe('PresenceBar', () => {
  test('自分だけなら何も表示しない', () => {
    members = [{ userId: 'me', name: '自分', path: pathname }];
    const { container } = render(<PresenceBar />);
    expect(container).toBeEmptyDOMElement();
  });

  test('他のメンバーが別の画面にいるだけなら何も表示しない', () => {
    members = [{ userId: 'u1', name: '山田', path: '/o/org1/history' }];
    const { container } = render(<PresenceBar />);
    expect(container).toBeEmptyDOMElement();
  });

  test('同じ画面を開いている他のメンバーの名前を「○○さん，△△さんもこの画面を開いています」と出す', () => {
    members = [
      { userId: 'me', name: '自分', path: pathname },
      { userId: 'u1', name: '山田', path: pathname },
      { userId: 'u2', name: '佐藤', path: pathname },
    ];
    render(<PresenceBar />);
    expect(screen.getByRole('status')).toHaveTextContent(
      '山田さん，佐藤さんもこの画面を開いています',
    );
    expect(screen.queryByText(/自分さん/)).toBeNull();
  });

  test('同じ人が複数のタブで開いていても名前は 1 回だけ', () => {
    members = [
      { userId: 'u1', name: '山田', path: pathname },
      { userId: 'u1', name: '山田', path: pathname },
    ];
    render(<PresenceBar />);
    expect(screen.getByRole('status')).toHaveTextContent(/^山田さんもこの画面を開いています$/);
  });
});

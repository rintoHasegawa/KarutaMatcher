import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { DbChangeListener, PresenceMeta } from '@/contexts/realtime-context';

let members: PresenceMeta[] = [];
let pathname = '/o/org1/players';
let listeners = new Set<DbChangeListener>();

vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
}));

const subscribeDbChanges = (listener: DbChangeListener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
vi.mock('@/contexts/realtime-context', () => ({
  useRealtime: () => ({
    status: 'connected',
    members,
    updatePresence: () => {},
    subscribeDbChanges,
    selfUserId: 'me',
  }),
}));

import { PresenceBar } from './PresenceBar';

/** GET /api/members/names の応答（サーバーが決めた 利用者 ID → 名前） */
let serverNames: Record<string, string>;
const fetchMock = vi.fn<(url: string) => Promise<Response>>(
  async () => new Response(JSON.stringify(serverNames)),
);

beforeEach(() => {
  members = [];
  pathname = '/o/org1/players';
  listeners = new Set();
  serverNames = { me: '自分', u1: '山田', u2: '佐藤' };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PresenceBar', () => {
  test.each([
    ['自分だけ', { userId: 'me', path: '/o/org1/players' }],
    ['他のメンバーが別の画面にいるだけ', { userId: 'u1', path: '/o/org1/history' }],
  ])('%sなら何も表示せず，名前も問い合わせない', async (_label, member) => {
    members = [member];
    const { container } = render(<PresenceBar />);
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('同じ画面を開いている他のメンバーの名前を「○○さん，△△さんもこの画面を開いています」と出す', async () => {
    members = [
      { userId: 'me', path: pathname },
      { userId: 'u1', path: pathname },
      { userId: 'u2', path: pathname },
    ];
    render(<PresenceBar />);
    expect(await screen.findByRole('status')).toHaveTextContent('山田さん，佐藤さんもこの画面を開いています');
    expect(screen.queryByText(/自分さん/)).toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/members/names']);
  });

  test('同じ人が複数のタブで開いていても名前は 1 回だけ', async () => {
    members = [
      { userId: 'u1', path: pathname },
      { userId: 'u1', path: pathname },
    ];
    render(<PresenceBar />);
    expect(await screen.findByRole('status')).toHaveTextContent(/^山田さんもこの画面を開いています$/);
  });

  test('在席情報で名乗った名前は使わず，サーバーの名前を出す．メンバーでない ID は出さない', async () => {
    members = [
      { userId: 'u1', name: '偽名', path: pathname },
      { userId: 'stranger', name: 'なりすまし', path: pathname },
    ];
    render(<PresenceBar />);
    expect(await screen.findByRole('status')).toHaveTextContent(/^山田さんもこの画面を開いています$/);
  });

  test('名前を取得できなければ何も表示しない', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockImplementationOnce(async () => new Response('{}', { status: 500 }));
    members = [{ userId: 'u1', name: '偽名', path: pathname }];
    const { container } = render(<PresenceBar />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    spy.mockRestore();
  });

  test.each(['memberships', 'players'] as const)('%s の変更の通知で名前を取り直す', async (table) => {
    members = [{ userId: 'u1', path: pathname }];
    render(<PresenceBar />);
    expect(await screen.findByRole('status')).toHaveTextContent('山田さん');

    serverNames = { u1: '山田（改）' };
    for (const listener of listeners) listener(table);

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('山田（改）さん'));
  });
});

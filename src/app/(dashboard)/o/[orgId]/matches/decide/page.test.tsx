import { describe, expect, test, vi } from 'vitest';

const redirect = vi.fn((path: string) => {
  // 本物の redirect と同じく，呼んだら先へ進まない
  throw new Error(`redirect: ${path}`);
});

vi.mock('next/navigation', () => ({ redirect: (path: string) => redirect(path) }));

import MatchDecidePage from './page';

// 仕様: 参加者選びと対戦決めは /matches の 1 画面．以前の URL はブックマーク等のために転送する
describe('MatchDecidePage（以前の URL）', () => {
  test('同じかるた会の /matches へ転送する', async () => {
    await expect(MatchDecidePage({ params: Promise.resolve({ orgId: 'org-a' }) })).rejects.toThrow(
      'redirect: /o/org-a/matches',
    );

    expect(redirect).toHaveBeenCalledTimes(1);
  });
});

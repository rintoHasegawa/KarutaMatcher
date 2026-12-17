/**
 * RealtimeProvider の代わりに，DB の変更の通知を手元から流すためのテスト用モック．
 *
 * 使い方:
 *   vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);
 *   import { emitDbChange, resetRealtimeMock } from '@/test-utils/realtime';
 *   emitDbChange('players'); // useRealtimeRefresh の購読者へ通知（300ms のデバウンス後に取り直される）
 */
import { act } from '@testing-library/react';

import type { RealtimeTable } from '@/constants/realtime';
import type { DbChangeListener } from '@/contexts/realtime-context';

const listeners = new Set<DbChangeListener>();

function subscribeDbChanges(listener: DbChangeListener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const value = {
  status: 'connected' as const,
  members: [],
  updatePresence: () => {},
  subscribeDbChanges,
  selfUserId: 'me',
};

/** vi.mock('@/contexts/realtime-context', ...) の戻り値に使う */
export const realtimeContextMock = {
  useRealtime: () => value,
  RealtimeProvider: ({ children }: { children: React.ReactNode }) => children,
};

/** DB の変更の通知を流す（null は参加・再接続＝全部取り直し） */
export function emitDbChange(table: RealtimeTable | null): void {
  act(() => {
    for (const listener of [...listeners]) listener(table);
  });
}

/** 今購読している数（アンマウントで解除されたかの確認用） */
export function realtimeListenerCount(): number {
  return listeners.size;
}

/**
 * RealtimeProvider の代わりに，DB の変更の通知を手元から流すためのテスト用モック．
 *
 * 使い方:
 *   vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);
 *   import { emitDbChange, resetRealtimeMock } from '@/test-utils/realtime';
 *   emitDbChange('players'); // useRealtimeRefresh の購読者へ通知（300ms のデバウンス後に取り直される）
 *   emitFormShare(payload); // ほかの人の画面から届いた，編集フォームの入力途中の内容を流す
 *   sentFormShares(); // この画面が送った，編集フォームの入力途中の内容
 */
import { act } from '@testing-library/react';

import type { RealtimeTable } from '@/constants/realtime';
import type { DbChangeListener, DraftChangeListener, FormShareListener, PresenceMeta } from '@/contexts/realtime-context';

const listeners = new Set<DbChangeListener>();
const draftListeners = new Set<DraftChangeListener>();
const formShareListeners = new Set<FormShareListener>();
const sent: Record<string, unknown>[] = [];

function subscribeDbChanges(listener: DbChangeListener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function subscribeDraftChanges(listener: DraftChangeListener) {
  draftListeners.add(listener);
  return () => {
    draftListeners.delete(listener);
  };
}

function subscribeFormShare(listener: FormShareListener) {
  formShareListeners.add(listener);
  return () => {
    formShareListeners.delete(listener);
  };
}

function sendFormShare(payload: Record<string, unknown>) {
  sent.push(payload);
}

const initialMembers: PresenceMeta[] = [];

let value = {
  status: 'connected' as const,
  members: initialMembers,
  updatePresence: () => {},
  subscribeDbChanges,
  subscribeDraftChanges,
  sendFormShare,
  subscribeFormShare,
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

/** 対戦決定の下書きの変更の通知を流す（null は参加・再接続） */
export function emitDraftChange(version: number | null): void {
  act(() => {
    for (const listener of [...draftListeners]) listener(version);
  });
}

/** ほかの人の画面から届いた，編集フォームの入力途中の内容を流す */
export function emitFormShare(payload: unknown): void {
  act(() => {
    for (const listener of [...formShareListeners]) listener(payload);
  });
}

/** この画面が送った，編集フォームの入力途中の内容（送った順） */
export function sentFormShares(): readonly Record<string, unknown>[] {
  return sent;
}

/** 在席情報を差し替える（描画には反映されないので，この後に rerender する） */
export function setRealtimeMembers(members: PresenceMeta[]): void {
  value = { ...value, members };
}

/** 送った内容の記録と在席情報を初期状態に戻す（beforeEach で呼ぶ） */
export function resetFormShareMock(): void {
  sent.length = 0;
  value = { ...value, members: initialMembers };
}

/** 今購読している数（アンマウントで解除されたかの確認用） */
export function realtimeListenerCount(): number {
  return listeners.size;
}

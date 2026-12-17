import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUDIT_TABLES } from '@/constants/audit';
import { REALTIME_REFRESH_DEBOUNCE_MS } from '@/constants/realtime';
import { emitDbChange } from '@/test-utils/realtime';

vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

import { useChangeHistory } from './use-change-history';
import type { AuditOperation } from '../utils/types';

const NAMES = { players: {}, gradeOptions: {}, gradeTemplates: {}, users: {} };

function op(id: string): AuditOperation {
  return {
    operationId: id,
    userId: null,
    actorType: 'system',
    lastSeq: 1,
    startedAt: '2026-12-16T02:00:00Z',
    changeCount: 1,
    tables: ['players'],
    restoreOf: null,
    changes: [],
  };
}

/** 呼ばれるたびに 1 つずつ操作を足した先頭ページを返す（cursor 付きは 2 ページ目） */
let firstPageVersion = 0;
let gate: Promise<void> | null = null;
const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (gate) await gate;
  if (url.includes('before=')) {
    return new Response(
      JSON.stringify({
        operations: [op('older')],
        names: NAMES,
        nextCursor: null,
        restorableSince: 'x',
      }),
    );
  }
  firstPageVersion += 1;
  return new Response(
    JSON.stringify({
      operations: [op(`v${firstPageVersion}`)],
      names: NAMES,
      nextCursor: 10,
      restorableSince: 'x',
    }),
  );
});

function firstPageCalls() {
  return fetchMock.mock.calls.filter(([url]) => !String(url).includes('before='));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  firstPageVersion = 0;
  gate = null;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderLoaded() {
  const view = renderHook(() => useChangeHistory(null));
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  expect(view.result.current.operations.map((o) => o.operationId)).toEqual(['v1']);
  return view;
}

describe('useChangeHistory: 他の人の変更の反映（リアルタイム）', () => {
  test('先頭ページだけを見ているときは，変更の通知で表示を切り替えずに先頭から読み直す', async () => {
    const { result } = await renderLoaded();

    let release!: () => void;
    gate = new Promise((r) => {
      release = r;
    });
    emitDbChange('players');
    await waitFor(() => expect(firstPageCalls()).toHaveLength(2));
    // 読み直しの間も「読み込み中」に切り替えず，今の一覧を出したまま
    expect(result.current.loading).toBe(false);
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['v1']);

    await act(async () => release());
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['v2']),
    );
    expect(result.current.hasNewChanges).toBe(false);
  });

  test.each(AUDIT_TABLES.map((t) => [t]))(
    '%s の変更でも読み直す（変更履歴の対象テーブルすべて）',
    async (table) => {
      await renderLoaded();
      emitDbChange(table);
      await waitFor(() => expect(firstPageCalls()).toHaveLength(2));
    },
  );

  test('参加・再接続（null）でも読み直す', async () => {
    await renderLoaded();
    emitDbChange(null);
    await waitFor(() => expect(firstPageCalls()).toHaveLength(2));
  });

  test('「もっと見る」の後は自動で読み直さず hasNewChanges を立てる（読んでいた位置を保つ）', async () => {
    const { result } = await renderLoaded();
    act(() => result.current.loadMore());
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['v1', 'older']),
    );
    expect(result.current.hasNewChanges).toBe(false);

    emitDbChange('matches');
    await waitFor(() => expect(result.current.hasNewChanges).toBe(true));
    await wait(50);
    expect(firstPageCalls()).toHaveLength(1);
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['v1', 'older']);
  });

  test('reload（最新の履歴を表示）で先頭から読み直し，hasNewChanges が消える', async () => {
    const { result } = await renderLoaded();
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.operations).toHaveLength(2));
    emitDbChange('players');
    await waitFor(() => expect(result.current.hasNewChanges).toBe(true));

    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.hasNewChanges).toBe(false);
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['v2']);
  });

  test('reload の後は先頭ページだけに戻るので，次の通知では再び自動で読み直す', async () => {
    const { result } = await renderLoaded();
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.operations).toHaveLength(2));
    await act(async () => {
      await result.current.reload();
    });

    emitDbChange('players');
    await waitFor(() => expect(firstPageCalls()).toHaveLength(3));
    expect(result.current.hasNewChanges).toBe(false);
  });

  test('絞り込みを変えて先頭から読み直すと hasNewChanges は消え，以後は自動で読み直す', async () => {
    const { result } = await renderLoaded();
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.operations).toHaveLength(2));
    emitDbChange('players');
    await waitFor(() => expect(result.current.hasNewChanges).toBe(true));

    act(() => result.current.setFilter({ dateFrom: '', dateTo: '', userId: '', table: 'players' }));
    await waitFor(() => expect(result.current.hasNewChanges).toBe(false));
    await waitFor(() => expect(firstPageCalls()).toHaveLength(2));

    emitDbChange('players');
    await waitFor(() => expect(firstPageCalls()).toHaveLength(3));
  });

  test('300ms 以内に続けて届いた通知は 1 回の読み直しにまとめる', async () => {
    await renderLoaded();
    emitDbChange('players');
    emitDbChange('matches');
    emitDbChange('match_rests');
    await wait(REALTIME_REFRESH_DEBOUNCE_MS + 150);
    expect(firstPageCalls()).toHaveLength(2);
  });
});

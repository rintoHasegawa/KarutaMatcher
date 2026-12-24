import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUDIT_MESSAGES } from '@/constants/audit';
import { renderWithAuth } from '@/test-utils/auth';
import { emitDbChange } from '@/test-utils/realtime';

vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ChangeHistoryView } from './ChangeHistoryView';
import type { AuditOperation } from '../utils/types';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const OP = 'aaaaaaaa-0000-4000-8000-000000000001';

const NAMES = { players: { [P1]: '山田', [P2]: '佐藤' }, gradeOptions: {}, gradeTemplates: {}, users: { [U1]: '山田太郎' } };

function playerEdit(startedAt: string, operationId = OP): AuditOperation {
  return {
    operationId,
    userId: U1,
    actorType: 'user',
    lastSeq: 5,
    startedAt,
    changeCount: 1,
    tables: ['players'],
    restoreOf: null,
    changes: [
      {
        seq: 5,
        action: 'UPDATE',
        tableName: 'players',
        recordId: P1,
        oldData: { id: P1, name: '山田', rank: 'B', deleted_at: null },
        newData: { id: P1, name: '山田', rank: 'A', deleted_at: null },
        createdAt: startedAt,
      },
    ],
  };
}

type Handler = (url: string, init?: RequestInit) => { status?: number; body: unknown };

let handler: Handler;
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const { status = 200, body } = handler(String(input), init);
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
});

function defaultHandler(operations: AuditOperation[]): Handler {
  return (url) => {
    if (url.startsWith('/api/audit-logs/attention')) return { body: { operations: [], names: NAMES } };
    if (url.startsWith('/api/audit-logs')) {
      return { body: { operations, names: NAMES, nextCursor: null, restorableSince: '2025-12-16T00:00:00Z' } };
    }
    throw new Error(`unexpected ${url}`);
  };
}

function callsTo(path: string) {
  return fetchMock.mock.calls.filter(([url]) => String(url) === path);
}

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  vi.useFakeTimers({ toFake: ['Date'] });
  // 日本時間 2026-12-16（水）15:00
  vi.setSystemTime(new Date('2026-12-16T06:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ChangeHistoryView', () => {
  test('日本時間の日付の見出しの下に操作のカードを並べる', async () => {
    handler = defaultHandler([
      playerEdit('2026-12-16T02:00:00Z', 'aaaaaaaa-0000-4000-8000-000000000002'),
      // UTC では 12/15 だが日本時間では 12/16
      playerEdit('2026-12-15T15:30:00Z', 'aaaaaaaa-0000-4000-8000-000000000003'),
      playerEdit('2026-12-15T14:30:00Z', 'aaaaaaaa-0000-4000-8000-000000000004'),
    ]);
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'viewer' } });

    const today = await screen.findByRole('region', { name: '今日 12月16日（水）' });
    const yesterday = screen.getByRole('region', { name: '昨日 12月15日（火）' });
    expect(within(today).getAllByText('山田さんの級を B級→A級 に変更')).toHaveLength(2);
    expect(within(yesterday).getAllByText('山田さんの級を B級→A級 に変更')).toHaveLength(1);
  });

  test('viewer には復元の UI（「元に戻す…」・詳細な復元）を出さない', async () => {
    handler = defaultHandler([playerEdit('2026-12-16T02:00:00Z')]);
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'viewer' } });

    await screen.findByText('山田さんの級を B級→A級 に変更');
    expect(screen.queryByRole('button', { name: '元に戻す…' })).not.toBeInTheDocument();
    expect(screen.queryByText('詳細な復元（日時を指定して戻す）')).not.toBeInTheDocument();
  });

  test('editor にも復元の UI を出さない', async () => {
    handler = defaultHandler([playerEdit('2026-12-16T02:00:00Z')]);
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'editor' } });

    await screen.findByText('山田さんの級を B級→A級 に変更');
    expect(screen.queryByRole('button', { name: '元に戻す…' })).not.toBeInTheDocument();
    expect(screen.queryByText('詳細な復元（日時を指定して戻す）')).not.toBeInTheDocument();
  });

  test('master は確認画面を開き，プレビューの maxSeq を添えて実行する', async () => {
    const user = userEvent.setup();
    const base = defaultHandler([playerEdit('2026-12-16T02:00:00Z')]);
    handler = (url, init) => {
      if (url === '/api/audit-logs/restore/preview') {
        return {
          body: {
            maxSeq: 77,
            names: NAMES,
            items: [
              {
                tableName: 'players',
                recordId: P1,
                kind: 'update',
                status: 'ok',
                reason: null,
                current: { id: P1, name: '山田', rank: 'A', deleted_at: null },
                target: { id: P1, name: '山田', rank: 'B', deleted_at: null },
              },
            ],
          },
        };
      }
      if (url === '/api/audit-logs/restore') return { body: { appliedCount: 1 } };
      return base(url, init);
    };
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'master' } });

    await user.click(await screen.findByRole('button', { name: '元に戻す…' }));

    expect(await screen.findByText(/山田さんの級が A級→B級 に戻ります/)).toBeInTheDocument();
    expect(JSON.parse(String(callsTo('/api/audit-logs/restore/preview')[0][1]?.body))).toEqual({
      mode: 'operation',
      operationId: OP,
      userId: U1,
      force: false,
    });

    await user.click(screen.getByRole('button', { name: '元に戻す' }));

    expect(await screen.findByText(AUDIT_MESSAGES.restored)).toBeInTheDocument();
    expect(JSON.parse(String(callsTo('/api/audit-logs/restore')[0][1]?.body))).toEqual({
      mode: 'operation',
      operationId: OP,
      userId: U1,
      force: false,
      expectedMaxSeq: 77,
    });
  });

  test('実行が 409（確認後に変更あり）ならエラーを出し，確認画面を取り直す', async () => {
    const user = userEvent.setup();
    const base = defaultHandler([playerEdit('2026-12-16T02:00:00Z')]);
    handler = (url, init) => {
      if (url === '/api/audit-logs/restore/preview') {
        return {
          body: {
            maxSeq: 1,
            names: NAMES,
            items: [
              { tableName: 'players', recordId: P1, kind: 'delete', status: 'ok', reason: null, current: { name: '山田' }, target: null },
            ],
          },
        };
      }
      if (url === '/api/audit-logs/restore') return { status: 409, body: { error: AUDIT_MESSAGES.restoreStale } };
      return base(url, init);
    };
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'admin' } });

    await user.click(await screen.findByRole('button', { name: '元に戻す…' }));
    await screen.findByText(/山田さんが消えます/);
    await user.click(screen.getByRole('button', { name: '元に戻す' }));

    expect(await screen.findByText(AUDIT_MESSAGES.restoreStale)).toBeInTheDocument();
    await waitFor(() => expect(callsTo('/api/audit-logs/restore/preview')).toHaveLength(2));
  });

  test('1 つの選手の履歴では見出しに名前を出し，確認が必要な変更は読まない', async () => {
    handler = defaultHandler([playerEdit('2026-12-16T02:00:00Z')]);
    renderWithAuth(<ChangeHistoryView record={{ table: 'players', recordId: P1 }} />, {
      session: { role: 'viewer', orgId: 'org-x' },
    });

    expect(await screen.findByRole('heading', { name: '山田さんの変更履歴' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← すべての変更履歴' })).toHaveAttribute('href', '/o/org-x/change-history');
    const listCall = fetchMock.mock.calls.find(([url]) => String(url).startsWith('/api/audit-logs?'));
    expect(String(listCall?.[0])).toBe(`/api/audit-logs?table=players&record=${P1}`);
    expect(callsTo('/api/audit-logs/attention')).toHaveLength(0);
  });

  test('変更履歴が無ければその旨を出す', async () => {
    handler = defaultHandler([]);
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'viewer' } });
    expect(await screen.findByText('変更履歴はありません。')).toBeInTheDocument();
  });
  test('「絞り込み」は普段は閉じており，開いて「何を」を選ぶとその条件で読み直す', async () => {
    const user = userEvent.setup();
    handler = defaultHandler([playerEdit('2026-12-16T02:00:00Z')]);
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'viewer' } });
    await screen.findByText('山田さんの級を B級→A級 に変更');

    expect(screen.queryByLabelText('何を')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '絞り込み' }));
    await user.selectOptions(screen.getByLabelText('何を'), '選手');

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/audit-logs?table=players')).toBe(true),
    );
    expect(screen.getByRole('button', { name: '絞り込み（1）' })).toBeInTheDocument();
  });

  test('「もっと見る」は前ページ末尾の seq（nextCursor）より前を読む', async () => {
    const user = userEvent.setup();
    let page = 0;
    handler = (url) => {
      if (url.startsWith('/api/audit-logs/attention')) return { body: { operations: [], names: NAMES } };
      page += 1;
      return {
        body: {
          operations: [playerEdit('2026-12-16T02:00:00Z', `aaaaaaaa-0000-4000-8000-00000000000${page}`)],
          names: NAMES,
          nextCursor: page === 1 ? 123 : null,
          restorableSince: '2025-12-16T00:00:00Z',
        },
      };
    };
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'viewer' } });

    await user.click(await screen.findByRole('button', { name: 'もっと見る' }));

    await waitFor(() => expect(screen.getAllByText('山田さんの級を B級→A級 に変更')).toHaveLength(2));
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/audit-logs?before=123')).toBe(true);
    expect(screen.queryByRole('button', { name: 'もっと見る' })).not.toBeInTheDocument();
  });

  test('「もっと見る」の後に他の人の変更が来たら「新しい変更があります」を出し，［最新の履歴を表示］で先頭から読み直す', async () => {
    const user = userEvent.setup();
    let page = 0;
    handler = (url) => {
      if (url.startsWith('/api/audit-logs/attention')) return { body: { operations: [], names: NAMES } };
      page += 1;
      return {
        body: {
          operations: [playerEdit('2026-12-16T02:00:00Z', `aaaaaaaa-0000-4000-8000-00000000000${page}`)],
          names: NAMES,
          nextCursor: url.includes('before=') ? null : 123,
          restorableSince: '2025-12-16T00:00:00Z',
        },
      };
    };
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'viewer' } });
    await user.click(await screen.findByRole('button', { name: 'もっと見る' }));
    await waitFor(() => expect(screen.getAllByText('山田さんの級を B級→A級 に変更')).toHaveLength(2));
    expect(screen.queryByText('新しい変更があります。')).not.toBeInTheDocument();

    emitDbChange('players');
    expect(await screen.findByText('新しい変更があります。')).toBeInTheDocument();
    // 読んでいた位置を保つため自動では読み直さない
    expect(screen.getAllByText('山田さんの級を B級→A級 に変更')).toHaveLength(2);

    const listCallsBefore = callsTo('/api/audit-logs').length;
    await user.click(screen.getByRole('button', { name: '最新の履歴を表示' }));
    await waitFor(() => expect(callsTo('/api/audit-logs').length).toBe(listCallsBefore + 1));
    await waitFor(() => expect(screen.queryByText('新しい変更があります。')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByText('山田さんの級を B級→A級 に変更')).toHaveLength(1));
  });

  test('「もっと見る」の後につなぎ直しても，新しい変更が無ければ「新しい変更があります」も「読み込み中」も出さない', async () => {
    const user = userEvent.setup();
    handler = (url) => {
      if (url.startsWith('/api/audit-logs/attention')) return { body: { operations: [], names: NAMES } };
      const isSecondPage = url.includes('before=');
      return {
        body: {
          operations: [
            playerEdit('2026-12-16T02:00:00Z', `aaaaaaaa-0000-4000-8000-00000000000${isSecondPage ? 2 : 1}`),
          ],
          names: NAMES,
          nextCursor: isSecondPage ? null : 123,
          restorableSince: '2025-12-16T00:00:00Z',
        },
      };
    };
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'viewer' } });
    await user.click(await screen.findByRole('button', { name: 'もっと見る' }));
    await waitFor(() => expect(screen.getAllByText('山田さんの級を B級→A級 に変更')).toHaveLength(2));
    const before = callsTo('/api/audit-logs').length;

    emitDbChange(null);
    await waitFor(() => expect(callsTo('/api/audit-logs').length).toBe(before + 1));
    expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument();
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByText('新しい変更があります。')).not.toBeInTheDocument();
    expect(screen.getAllByText('山田さんの級を B級→A級 に変更')).toHaveLength(2);
  });

  test('先頭ページだけのときは他の人の変更で自動的に読み直し，「新しい変更があります」は出さない', async () => {
    handler = defaultHandler([playerEdit('2026-12-16T02:00:00Z')]);
    renderWithAuth(<ChangeHistoryView record={null} />, { session: { role: 'viewer' } });
    await screen.findByText('山田さんの級を B級→A級 に変更');
    const before = callsTo('/api/audit-logs').length;

    emitDbChange('players');
    await waitFor(() => expect(callsTo('/api/audit-logs').length).toBe(before + 1));
    expect(screen.queryByText('新しい変更があります。')).not.toBeInTheDocument();
    expect(screen.getByText('山田さんの級を B級→A級 に変更')).toBeInTheDocument();
  });
});

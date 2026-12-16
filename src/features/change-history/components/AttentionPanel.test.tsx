import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { AttentionPanel } from './AttentionPanel';
import type { AttentionPage, AuditOperation } from '../utils/types';

const P1 = '11111111-1111-4111-8111-111111111111';

function operation(i: number): AuditOperation {
  return {
    operationId: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`,
    userId: null,
    actorType: 'system',
    lastSeq: i,
    startedAt: '2026-12-16T05:20:00Z',
    changeCount: 1,
    tables: ['players'],
    restoreOf: null,
    changes: [
      {
        seq: i,
        action: 'DELETE',
        tableName: 'players',
        recordId: P1,
        oldData: { id: P1, name: `選手${i}` },
        newData: null,
        createdAt: '2026-12-16T05:20:00Z',
      },
    ],
  };
}

function page(n: number): AttentionPage {
  return {
    operations: Array.from({ length: n }, (_, i) => operation(i + 1)),
    names: { players: {}, gradeOptions: {}, gradeTemplates: {}, users: {} },
  };
}

function renderPanel(props: Partial<React.ComponentProps<typeof AttentionPanel>>) {
  return render(
    <AttentionPanel data={page(0)} loading={false} error={null} canRestore={false} onRestore={vi.fn()} {...props} />,
  );
}

describe('AttentionPanel', () => {
  test('確認が必要な変更が無ければ何も出さない', () => {
    const { container } = renderPanel({ data: page(0) });
    expect(container).toBeEmptyDOMElement();
  });

  test('読み込み中は出さない', () => {
    const { container } = renderPanel({ data: page(2), loading: true });
    expect(container).toBeEmptyDOMElement();
  });

  test('最初の 3 件だけを出し，残りは「もっと見る」で出す', async () => {
    const user = userEvent.setup();
    renderPanel({ data: page(5) });

    expect(screen.getByRole('heading', { name: /確認が必要な変更（直近 30 日）/ })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').filter((li) => li.textContent?.includes('を完全に削除'))).toHaveLength(3);

    await user.click(screen.getByRole('button', { name: 'もっと見る（ほか 2 件）' }));

    expect(screen.getAllByText(/を完全に削除/)).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /もっと見る/ })).not.toBeInTheDocument();
  });

  test('3 件以下なら「もっと見る」を出さない', () => {
    renderPanel({ data: page(3) });
    expect(screen.queryByRole('button', { name: /もっと見る/ })).not.toBeInTheDocument();
  });

  test('取得に失敗したらエラーを出す', () => {
    renderPanel({ data: page(0), error: '確認が必要な変更の取得に失敗しました' });
    expect(screen.getByText('確認が必要な変更の取得に失敗しました')).toBeInTheDocument();
  });
});

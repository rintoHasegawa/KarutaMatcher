import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { OperationCard } from './OperationCard';
import type { AuditChange, AuditNames, AuditOperation } from '../utils/types';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';

const NAMES: AuditNames = { players: { [P1]: '山田', [P2]: '佐藤' }, gradeOptions: {}, gradeTemplates: {}, users: { [U1]: '山田太郎' } };

function change(overrides: Partial<AuditChange>): AuditChange {
  return {
    seq: 1,
    action: 'UPDATE',
    tableName: 'players',
    recordId: P1,
    oldData: { id: P1, name: '山田', rank: 'B', deleted_at: null },
    newData: { id: P1, name: '山田', rank: 'A', deleted_at: null },
    createdAt: '2026-12-16T05:20:00Z',
    ...overrides,
  };
}

function operation(overrides: Partial<AuditOperation> = {}): AuditOperation {
  const changes = overrides.changes ?? [change({})];
  return {
    operationId: 'aaaaaaaa-0000-4000-8000-000000000001',
    userId: U1,
    actorType: 'user',
    lastSeq: 1,
    startedAt: '2026-12-16T05:20:00Z',
    changeCount: changes.length,
    tables: [...new Set(changes.map((c) => c.tableName))],
    restoreOf: null,
    changes,
    ...overrides,
  };
}

function renderCard(op: AuditOperation, canRestore: boolean) {
  const onRestore = vi.fn();
  render(
    <ul>
      <OperationCard operation={op} names={NAMES} canRestore={canRestore} onRestore={onRestore} />
    </ul>,
  );
  return onRestore;
}

describe('OperationCard', () => {
  test('操作者・要約・正確な日時（ホバー）を出し，技術的な語は出さない', () => {
    renderCard(operation(), false);
    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.getByText('山田さんの級を B級→A級 に変更')).toBeInTheDocument();
    expect(document.querySelector('time')).toHaveAttribute('title', '2026/12/16 14:20');
    expect(document.body.textContent).not.toMatch(/players|aaaaaaaa/);
  });

  test('「詳細を見る」で変更前→変更後を開く', async () => {
    const user = userEvent.setup();
    renderCard(operation(), false);
    await user.click(screen.getByRole('button', { name: '詳細を見る' }));
    expect(screen.getByText('級:')).toBeInTheDocument();
    expect(screen.getByText(/B級 → A級/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '詳細を閉じる' })).toHaveAttribute('aria-expanded', 'true');
  });

  test('復元できない人（viewer・editor）には「元に戻す…」を出さない', () => {
    renderCard(operation(), false);
    expect(screen.queryByRole('button', { name: '元に戻す…' })).not.toBeInTheDocument();
  });

  test('master 以上には「元に戻す…」を出し，押すと確認へ進む', async () => {
    const user = userEvent.setup();
    const op = operation();
    const onRestore = renderCard(op, true);
    await user.click(screen.getByRole('button', { name: '元に戻す…' }));
    expect(onRestore).toHaveBeenCalledWith(op);
  });

  test('メンバーの変更だけの操作は戻せないため「元に戻す…」を出さない', () => {
    renderCard(
      operation({
        changes: [
          change({
            tableName: 'memberships',
            oldData: { user_id: U1, role: 'viewer' },
            newData: { user_id: U1, role: 'editor' },
          }),
        ],
      }),
      true,
    );
    expect(screen.queryByRole('button', { name: '元に戻す…' })).not.toBeInTheDocument();
  });

  test('確認が必要な変更には警告の目印と理由を付ける', () => {
    renderCard(
      operation({
        changes: [
          change({
            tableName: 'matches',
            action: 'DELETE',
            oldData: { date: '2026-12-16', match_no: 1, player1_id: P1, player2_id: P2 },
            newData: null,
          }),
        ],
      }),
      false,
    );
    expect(screen.getByText(/対戦を削除/, { selector: 'span' })).toBeInTheDocument();
  });

  test('確認が不要な変更には目印を付けない', () => {
    renderCard(operation(), false);
    expect(screen.queryByText(/⚠/)).not.toBeInTheDocument();
  });
});

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { RestoreDialog } from './RestoreDialog';
import type { AuditNames, RestoreItem, RestorePreview, RestoreTarget } from '../utils/types';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const OP = 'aaaaaaaa-0000-4000-8000-000000000001';

const NAMES: AuditNames = { players: { [P1]: '山田', [P2]: '佐藤' }, gradeOptions: {}, gradeTemplates: {}, users: {} };
const OPERATION_TARGET: RestoreTarget = { mode: 'operation', operationId: OP, userId: null };
const SINCE_TARGET: RestoreTarget = { mode: 'since', since: '2026-12-16T05:20:00.000Z' };

const MATCH = { date: '2026-12-16', match_no: 3, player1_id: P1, player2_id: P2 };

function item(overrides: Partial<RestoreItem>): RestoreItem {
  return {
    tableName: 'matches',
    recordId: crypto.randomUUID(),
    kind: 'delete',
    status: 'ok',
    reason: null,
    current: MATCH,
    target: null,
    ...overrides,
  };
}

function preview(items: RestoreItem[]): RestorePreview {
  return { maxSeq: 10, items, names: NAMES };
}

function renderDialog(props: Partial<React.ComponentProps<typeof RestoreDialog>> = {}) {
  const handlers = { onForceChange: vi.fn(), onConfirm: vi.fn(), onCancel: vi.fn() };
  render(
    <RestoreDialog
      target={OPERATION_TARGET}
      preview={null}
      force={false}
      loading={false}
      executing={false}
      error={null}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

function confirmButton() {
  return screen.getByRole('button', { name: '元に戻す' });
}

describe('RestoreDialog', () => {
  test('種類ごとに集計した要約を出し，実行できる', async () => {
    const user = userEvent.setup();
    const h = renderDialog({ preview: preview([item({}), item({})]) });

    expect(screen.getByText(/対戦が 2 件消えます/)).toBeInTheDocument();
    expect(confirmButton()).toBeEnabled();
    await user.click(confirmButton());
    expect(h.onConfirm).toHaveBeenCalledTimes(1);
  });

  test('読み込み中は実行できない', () => {
    renderDialog({ loading: true, preview: null });
    expect(screen.getByText('確認しています...')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
  });

  test('戻す変更が無ければ実行できない', () => {
    renderDialog({ preview: preview([item({ status: 'noop' })]) });
    expect(confirmButton()).toBeDisabled();
  });

  test('競合だけのとき: 既定は戻さない旨を出して実行不可，上書きのチェックを出す', async () => {
    const user = userEvent.setup();
    const h = renderDialog({ preview: preview([item({ status: 'conflict' }), item({ status: 'conflict' })]) });

    expect(screen.getByText(/2 件は後から変更されているため戻しません/)).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
    const checkbox = screen.getByRole('checkbox', { name: /後から変更された 2 件も上書きして元に戻す/ });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    expect(h.onForceChange).toHaveBeenCalledWith(true);
  });

  test('上書きを選ぶと競合も戻す件数に入り，実行できる', () => {
    renderDialog({ force: true, preview: preview([item({ status: 'conflict' })]) });
    expect(screen.queryByText(/戻しません/)).not.toBeInTheDocument();
    expect(confirmButton()).toBeEnabled();
  });

  test('日時指定の復元では上書きのチェックを出さない', () => {
    renderDialog({ target: SINCE_TARGET, preview: preview([item({}), item({ status: 'conflict' })]) });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByText(/2026\/12\/16 14:20 以降の変更をまとめて元に戻します/)).toBeInTheDocument();
  });

  test('戻せない行があれば実行できない', () => {
    renderDialog({
      preview: preview([item({}), item({ status: 'error', reason: 'foreign_key_violation' })]),
    });
    expect(confirmButton()).toBeDisabled();
    expect(screen.getByText(/戻せないものがあるため実行できません/)).toBeInTheDocument();
  });

  test('メンバーの変更・かるた会の設定は戻せない旨を要約に出す', () => {
    renderDialog({
      preview: preview([
        item({}),
        item({ tableName: 'memberships', status: 'excluded', reason: 'not_restorable_table', current: {} }),
        item({ tableName: 'organizations', status: 'excluded', reason: 'org_settings_not_restorable', current: {} }),
      ]),
    });
    expect(screen.getByText(/メンバーの変更 1 件は戻せません/)).toBeInTheDocument();
    expect(screen.getByText(/並び順などのかるた会の設定は今のまま残ります/)).toBeInTheDocument();
  });

  test('「詳しく見る」で行ごとの詳細を開く（戻せない・競合を先に）', async () => {
    const user = userEvent.setup();
    renderDialog({
      preview: preview([item({}), item({ status: 'conflict', reason: 'changed_after_operation' })]),
    });

    expect(screen.queryByText('競合（後から別の変更あり）')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '詳しく見る（2 件）' }));

    const list = screen.getByRole('button', { name: '詳細を閉じる' }).nextElementSibling as HTMLElement;
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('競合（後から別の変更あり）');
    expect(rows[0]).toHaveTextContent('この操作の後に別の変更があります');
    expect(rows[1]).toHaveTextContent('戻す');
  });

  test('エラーを表示し，「やめる」で閉じる', async () => {
    const user = userEvent.setup();
    const h = renderDialog({ preview: preview([item({})]), error: '確認画面を開いた後に変更がありました' });
    expect(screen.getByText('確認画面を開いた後に変更がありました')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'やめる' }));
    expect(h.onCancel).toHaveBeenCalled();
  });

  test('実行中はボタンを押せない', () => {
    renderDialog({ preview: preview([item({})]), executing: true });
    expect(screen.getByRole('button', { name: '戻しています...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'やめる' })).toBeDisabled();
  });
});

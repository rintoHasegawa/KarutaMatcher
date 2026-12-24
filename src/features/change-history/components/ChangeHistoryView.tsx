'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/Button';
import { AUDIT_RETENTION_DAYS, AUDIT_TABLE_LABELS, AUDIT_TABLES, type AuditTable } from '@/constants/audit';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { orgPath } from '@/constants/org';
import { useSession } from '@/contexts/auth-context';
import { useOrgId } from '@/contexts/org-context';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/roles';
import { formatDateHeading, jstDateKey } from '@/utils/jst-time';

import { EMPTY_FILTER, useChangeHistory } from '../hooks/use-change-history';
import { useAttention } from '../hooks/use-attention';
import { useRestore } from '../hooks/use-restore';
import { recordTitle } from '../utils/describe-change';
import type { AuditOperation, ChangeHistoryFilter, RecordScope } from '../utils/types';

import { AttentionPanel } from './AttentionPanel';
import { OperationCard } from './OperationCard';
import { RestoreDialog } from './RestoreDialog';

/** datetime-local の値（端末のタイムゾーン）の形にする */
function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const inputClass =
  'mt-1 block w-full rounded border border-gray-300 px-2 py-1.5 text-sm focus:border-blue-500 focus:outline-none';

/** 操作を日本時間の日付ごとにまとめる（新しい日が先） */
function groupByDay(operations: AuditOperation[]): { key: string; operations: AuditOperation[] }[] {
  const groups: { key: string; operations: AuditOperation[] }[] = [];
  for (const op of operations) {
    const key = jstDateKey(op.startedAt);
    const last = groups[groups.length - 1];
    if (last?.key === key) last.operations.push(op);
    else groups.push({ key, operations: [op] });
  }
  return groups;
}

function countActiveFilters(filter: ChangeHistoryFilter): number {
  return Object.values(filter).filter(Boolean).length;
}

type ChangeHistoryViewProps = {
  /** 指定すると，その選手・対戦だけの履歴を表示する（対戦履歴・選手一覧の「最終変更」から開く） */
  record: RecordScope | null;
};

/**
 * 変更履歴画面．日ごとの見出しの下に操作をカードで並べる．
 * 上部に「確認が必要な変更」，master 以上には各カードの「元に戻す…」と，折りたたんだ「詳細な復元（日時を指定して戻す）」を出す．
 */
export function ChangeHistoryView({ record }: ChangeHistoryViewProps) {
  const session = useSession();
  const orgId = useOrgId();
  const canRestore = ORG_SETTINGS_ROLES.includes(session.role);
  const history = useChangeHistory(record);
  const attention = useAttention(record === null);
  const { refetch: refetchAttention } = attention;
  const restore = useRestore(() => {
    void history.reload();
    void refetchAttention();
  });
  const [since, setSince] = useState('');
  const [showFilter, setShowFilter] = useState(false);

  const days = useMemo(() => groupByDay(history.operations), [history.operations]);
  const activeFilters = countActiveFilters(history.filter);
  const title = record ? recordTitle(record.table, history.operations, history.names) : null;

  function updateFilter(patch: Partial<ChangeHistoryFilter>) {
    history.setFilter((prev) => ({ ...prev, ...patch }));
  }

  function handleRestoreOperation(operation: AuditOperation) {
    restore.open({ mode: 'operation', operationId: operation.operationId, userId: operation.userId });
  }

  function handleRestoreSince(e: React.FormEvent) {
    e.preventDefault();
    if (!since) return;
    restore.open({ mode: 'since', since: new Date(since).toISOString() });
  }

  const minSince = history.restorableSince ? toLocalInputValue(new Date(history.restorableSince)) : undefined;

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      {record ? (
        <>
          <Link href={orgPath(orgId, '/change-history')} className="text-sm text-blue-600 hover:underline">
            ← すべての変更履歴
          </Link>
          <h1 className="mt-2 text-xl font-bold text-gray-900">
            {title ?? AUDIT_TABLE_LABELS[record.table as AuditTable] ?? ''}の変更履歴
          </h1>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-xl font-bold text-gray-900">変更履歴</h1>
            <button
              type="button"
              onClick={() => setShowFilter((v) => !v)}
              aria-expanded={showFilter}
              aria-controls="change-history-filter"
              className="rounded border border-gray-300 bg-white px-3 py-1 text-sm text-gray-700 hover:bg-gray-50"
            >
              絞り込み{activeFilters > 0 ? `（${activeFilters}）` : ''}
            </button>
          </div>
          <p className="mt-1 text-sm text-gray-500">
            だれがいつ何を変えたかを{AUDIT_RETENTION_DAYS}日間記録しています。
          </p>
        </>
      )}

      {restore.message && (
        <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          {restore.message}
        </div>
      )}

      {!record && showFilter && (
        <div id="change-history-filter" className="mt-4 rounded-lg border border-gray-200 bg-white p-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="text-sm text-gray-700">
              いつから
              <input
                type="date"
                value={history.filter.dateFrom}
                onChange={(e) => updateFilter({ dateFrom: e.target.value })}
                className={inputClass}
              />
            </label>
            <label className="text-sm text-gray-700">
              いつまで
              <input
                type="date"
                value={history.filter.dateTo}
                onChange={(e) => updateFilter({ dateTo: e.target.value })}
                className={inputClass}
              />
            </label>
            <label className="text-sm text-gray-700">
              だれが
              <select
                value={history.filter.userId}
                onChange={(e) => updateFilter({ userId: e.target.value })}
                className={inputClass}
              >
                <option value="">全員</option>
                {Object.entries(history.knownUsers).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-gray-700">
              何を
              <select
                value={history.filter.table}
                onChange={(e) => updateFilter({ table: e.target.value })}
                className={inputClass}
              >
                <option value="">すべて</option>
                {AUDIT_TABLES.map((t) => (
                  <option key={t} value={t}>
                    {AUDIT_TABLE_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {activeFilters > 0 && (
            <button
              type="button"
              onClick={() => history.setFilter(EMPTY_FILTER)}
              className="mt-2 text-xs text-gray-500 hover:text-gray-700"
            >
              絞り込みを解除
            </button>
          )}
        </div>
      )}

      {!record && activeFilters === 0 && (
        <AttentionPanel
          data={attention.data}
          loading={attention.loading}
          error={attention.error}
          canRestore={canRestore}
          onRestore={handleRestoreOperation}
        />
      )}

      {history.hasNewChanges && (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800"
        >
          <span>新しい変更があります。</span>
          <button
            type="button"
            onClick={() => void history.reload()}
            className="font-medium text-blue-700 underline hover:text-blue-900"
          >
            最新の履歴を表示
          </button>
        </div>
      )}

      {history.error && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {history.error}
        </div>
      )}

      <div className="mt-6 space-y-6">
        {days.map((day) => (
          <section key={day.key} aria-label={formatDateHeading(day.key)}>
            <h2 className="sticky top-0 z-10 bg-background/95 py-1 text-sm font-bold text-gray-700">
              {formatDateHeading(day.key)}
            </h2>
            <ul className="mt-2 space-y-2">
              {day.operations.map((operation) => (
                <OperationCard
                  key={`${operation.operationId}:${operation.userId ?? 'system'}`}
                  operation={operation}
                  names={history.names}
                  canRestore={canRestore}
                  onRestore={handleRestoreOperation}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>

      {history.loading ? (
        <p className="py-6 text-center text-sm text-gray-500">読み込み中...</p>
      ) : history.operations.length === 0 && !history.error ? (
        <p className="py-6 text-center text-sm text-gray-500">変更履歴はありません。</p>
      ) : (
        history.hasMore && (
          <div className="mt-4 text-center">
            <Button variant="secondary" onClick={history.loadMore}>
              もっと見る
            </Button>
          </div>
        )
      )}

      {canRestore && !record && (
        <details className="mt-10 rounded-lg border border-gray-200 bg-white p-3 text-sm">
          <summary className="cursor-pointer text-gray-600">詳細な復元（日時を指定して戻す）</summary>
          <form onSubmit={handleRestoreSince} className="mt-3">
            <p className="text-xs text-gray-500">
              指定した日時より後の変更（選手・対戦・休み・区分・区分テンプレートの選択）をまとめて元に戻します。
              メンバーの変更とかるた会の名前・並び順は戻りません。実行前に確認画面が出ます。
            </p>
            <div className="mt-2 flex flex-wrap items-end gap-3">
              <label className="text-sm text-gray-700">
                この日時より後を戻す
                <input
                  type="datetime-local"
                  value={since}
                  min={minSince}
                  onChange={(e) => setSince(e.target.value)}
                  required
                  className={inputClass}
                />
              </label>
              <Button type="submit" variant="secondary" disabled={!since}>
                内容を確認する
              </Button>
            </div>
          </form>
        </details>
      )}

      <RestoreDialog
        target={restore.target}
        preview={restore.preview}
        force={restore.force}
        loading={restore.loading}
        executing={restore.executing}
        error={restore.error}
        onForceChange={restore.setForce}
        onConfirm={restore.execute}
        onCancel={restore.close}
      />
    </div>
  );
}

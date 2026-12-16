'use client';

import { useState } from 'react';

import { ATTENTION_REASON_LABELS, attentionReasonsForOperation } from '@/utils/audit-attention';
import { formatJstDateTime, formatRelativeTime } from '@/utils/jst-time';

import { actorLabel, describeChange, diffFields, isRestorableChange } from '../utils/describe-change';
import { CATEGORY_STYLES, operationCategory, summarizeOperation } from '../utils/summarize';
import type { AuditNames, AuditOperation } from '../utils/types';

type OperationCardProps = {
  operation: AuditOperation;
  names: AuditNames;
  canRestore: boolean;
  onRestore: (operation: AuditOperation) => void;
};

/**
 * 変更履歴の 1 操作のカード．
 * 種類のアイコン・操作者・相対時刻・短い要約を出し，確認が必要な変更には警告色の目印を付ける．
 * 「詳細」で行ごとの変更前→変更後を開く．master 以上には「元に戻す…」（確認画面へ）を出す．
 */
export function OperationCard({ operation, names, canRestore, onRestore }: OperationCardProps) {
  const [expanded, setExpanded] = useState(false);
  const category = CATEGORY_STYLES[operationCategory(operation)];
  const reasons = attentionReasonsForOperation(operation);
  const restorable = operation.changes.some(isRestorableChange);
  const detailsId = `operation-${operation.operationId}-${operation.userId ?? 'system'}`;

  return (
    <li
      className={`rounded-lg border bg-white p-3 ${reasons.length > 0 ? 'border-amber-300' : 'border-gray-200'}`}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg ${category.className}`}
        >
          {category.icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium text-gray-900">{actorLabel(operation, names)}</span>
            <time
              dateTime={operation.startedAt}
              title={formatJstDateTime(operation.startedAt)}
              className="text-xs text-gray-500"
            >
              {formatRelativeTime(operation.startedAt)}
            </time>
          </div>
          <p className="mt-0.5 text-sm text-gray-800 wrap-anywhere">{summarizeOperation(operation, names)}</p>
          {reasons.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {reasons.map((reason) => (
                <span key={reason} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">
                  ⚠ {ATTENTION_REASON_LABELS[reason]}
                </span>
              ))}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-controls={detailsId}
              className="text-xs text-blue-600 hover:underline"
            >
              {expanded ? '詳細を閉じる' : '詳細を見る'}
            </button>
            {canRestore && restorable && (
              // 誤って押しても確認画面が出るだけだが，目立たせすぎないよう控えめな枠線ボタンにする
              <button
                type="button"
                onClick={() => onRestore(operation)}
                className="rounded border border-gray-300 px-2 py-0.5 text-xs text-gray-600 hover:bg-gray-100"
              >
                元に戻す…
              </button>
            )}
          </div>
        </div>
      </div>

      {expanded && (
        <ul id={detailsId} className="mt-3 space-y-2 rounded bg-gray-50 p-3 text-sm">
          {operation.changes.map((change) => {
            const diffs = diffFields(change.tableName, change.oldData, change.newData, names);
            return (
              <li key={change.seq}>
                <p className="text-gray-800 wrap-anywhere">{describeChange(change, names)}</p>
                {change.action === 'UPDATE' && diffs.length > 0 && (
                  <ul className="mt-0.5 space-y-0.5 text-xs text-gray-600">
                    {diffs.map((d) => (
                      <li key={d.field} className="wrap-anywhere">
                        <span className="text-gray-500">{d.label}:</span> {d.before} → {d.after}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
          {operation.changeCount > operation.changes.length && (
            <li className="text-xs text-gray-500">
              ほか {operation.changeCount - operation.changes.length} 件（表示は先頭 {operation.changes.length} 件まで）
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

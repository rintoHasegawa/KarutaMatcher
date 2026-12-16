'use client';

import { useState } from 'react';

import { AUDIT_ATTENTION_DAYS, AUDIT_ATTENTION_INITIAL_COUNT } from '@/constants/audit';

import type { AttentionPage, AuditOperation } from '../utils/types';

import { OperationCard } from './OperationCard';

type AttentionPanelProps = {
  data: AttentionPage;
  loading: boolean;
  error: string | null;
  canRestore: boolean;
  onRestore: (operation: AuditOperation) => void;
};

/** 画面上部の「確認が必要な変更」（過去の結果の書き換え・削除・元に戻す操作）．無ければ何も出さない */
export function AttentionPanel({ data, loading, error, canRestore, onRestore }: AttentionPanelProps) {
  const [showAll, setShowAll] = useState(false);
  if (loading || (data.operations.length === 0 && !error)) return null;

  const shown = showAll ? data.operations : data.operations.slice(0, AUDIT_ATTENTION_INITIAL_COUNT);
  const rest = data.operations.length - shown.length;

  return (
    <section aria-labelledby="attention-title" className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-3">
      <h2 id="attention-title" className="text-sm font-bold text-amber-900">
        ⚠ 確認が必要な変更（直近 {AUDIT_ATTENTION_DAYS} 日）
      </h2>
      <p className="mt-0.5 text-xs text-amber-800">
        過去の対戦結果の書き換え・対戦や選手の削除・元に戻す操作です。心当たりが無ければ、操作した人に確認してください。
      </p>
      {error ? (
        <p className="mt-2 text-sm text-red-700">{error}</p>
      ) : (
        <>
          <ul className="mt-2 space-y-2">
            {shown.map((operation) => (
              <OperationCard
                key={`${operation.operationId}:${operation.userId ?? 'system'}`}
                operation={operation}
                names={data.names}
                canRestore={canRestore}
                onRestore={onRestore}
              />
            ))}
          </ul>
          {rest > 0 && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="mt-2 text-xs text-amber-900 hover:underline"
            >
              もっと見る（ほか {rest} 件）
            </button>
          )}
        </>
      )}
    </section>
  );
}

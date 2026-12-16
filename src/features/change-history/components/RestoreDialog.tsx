'use client';

import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/Button';

import {
  describeRestoreItem,
  formatDateTime,
  RESTORE_REASON_LABELS,
  RESTORE_STATUS_LABELS,
} from '../utils/describe-change';
import { summarizeRestore } from '../utils/summarize';
import type { RestoreItem, RestorePreview, RestoreTarget } from '../utils/types';

type RestoreDialogProps = {
  target: RestoreTarget | null;
  preview: RestorePreview | null;
  force: boolean;
  loading: boolean;
  executing: boolean;
  error: string | null;
  onForceChange: (value: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
};

const STATUS_STYLES: Record<RestoreItem['status'], string> = {
  ok: 'text-blue-700',
  conflict: 'text-amber-700',
  noop: 'text-gray-400',
  forbidden: 'text-gray-400',
  excluded: 'text-gray-400',
  error: 'text-red-700',
};

const TONE_STYLES = {
  change: 'text-gray-900',
  warn: 'text-amber-800',
  muted: 'text-gray-500',
} as const;

/** 詳細の表示順（戻せない・競合を先に見せる） */
const STATUS_ORDER: RestoreItem['status'][] = ['error', 'conflict', 'ok', 'excluded', 'forbidden', 'noop'];

function targetLabel(target: RestoreTarget): string {
  return target.mode === 'since'
    ? `${formatDateTime(target.since)} 以降の変更をまとめて元に戻します。`
    : 'この操作で行った変更を元に戻します。';
}

/**
 * 復元の確認画面．何が変わるかを種類ごとの短い要約で示し，行ごとの詳細は「詳しく見る」で開く．
 * 後から変更された行（競合）は既定で戻さず，チェックで上書きを選べる．
 */
export function RestoreDialog({
  target,
  preview,
  force,
  loading,
  executing,
  error,
  onForceChange,
  onConfirm,
  onCancel,
}: RestoreDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [showDetails, setShowDetails] = useState(false);
  const open = target !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const items = [...(preview?.items ?? [])].sort(
    (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status),
  );
  const summary = preview ? summarizeRestore(preview.items, preview.names, force) : null;
  const canForce = target?.mode === 'operation' && (summary?.conflictCount ?? 0) > 0;
  const blocked = !summary || summary.applicableCount === 0 || summary.errorCount > 0;

  function handleCancel() {
    setShowDetails(false);
    onCancel();
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="restore-dialog-title"
      className="fixed top-1/2 left-1/2 max-h-[85vh] w-[min(36rem,95vw)] -translate-x-1/2 -translate-y-1/2 rounded-lg p-0 backdrop:bg-black/50"
      onClose={handleCancel}
    >
      <div className="flex max-h-[85vh] flex-col p-5">
        <h2 id="restore-dialog-title" className="text-lg font-bold">
          元に戻しますか？
        </h2>
        {target && <p className="mt-1 text-sm text-gray-600">{targetLabel(target)}</p>}

        {error && (
          <div className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}

        <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
          {loading || !summary ? (
            <p className="py-6 text-center text-sm text-gray-500">確認しています...</p>
          ) : (
            <>
              {summary.lines.length === 0 ? (
                <p className="py-4 text-center text-sm text-gray-500">戻す変更はありません。</p>
              ) : (
                <ul className="space-y-1.5 rounded-lg bg-gray-50 p-3 text-sm">
                  {summary.lines.map((line, i) => (
                    <li key={i} className={`wrap-anywhere ${TONE_STYLES[line.tone]}`}>
                      {line.tone === 'warn' ? '⚠ ' : line.tone === 'change' ? '・' : ''}
                      {line.text}
                    </li>
                  ))}
                </ul>
              )}

              {canForce && (
                <label className="mt-3 flex items-start gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={force}
                    onChange={(e) => onForceChange(e.target.checked)}
                  />
                  後から変更された {summary.conflictCount} 件も上書きして元に戻す
                </label>
              )}
              {summary.errorCount > 0 && (
                <p className="mt-3 text-xs text-red-700">
                  戻せないものがあるため実行できません。「詳しく見る」で該当するデータを確認してください。
                </p>
              )}

              {items.length > 0 && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => setShowDetails((v) => !v)}
                    aria-expanded={showDetails}
                    className="text-xs text-blue-600 hover:underline"
                  >
                    {showDetails ? '詳細を閉じる' : `詳しく見る（${items.length} 件）`}
                  </button>
                  {showDetails && (
                    <ul className="mt-2 divide-y text-sm">
                      {items.map((item) => (
                        <li key={`${item.tableName}:${item.recordId}`} className="py-1.5">
                          <span className={`mr-2 text-xs font-medium ${STATUS_STYLES[item.status]}`}>
                            {RESTORE_STATUS_LABELS[item.status]}
                          </span>
                          <span className="wrap-anywhere text-gray-800">{describeRestoreItem(item, preview!.names)}</span>
                          {item.reason && item.status !== 'forbidden' && (
                            <p className="text-xs text-gray-500">{RESTORE_REASON_LABELS[item.reason] ?? item.reason}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={handleCancel} disabled={executing}>
            やめる
          </Button>
          <Button onClick={onConfirm} disabled={loading || executing || blocked}>
            {executing ? '戻しています...' : '元に戻す'}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

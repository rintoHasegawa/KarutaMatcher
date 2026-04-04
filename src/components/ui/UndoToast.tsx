'use client';

import { useEffect } from 'react';

import { useUndo } from '@/contexts/undo-context';

const TOAST_DURATION_MS = 10000;

/** 操作後に「元に戻す」ボタン付きのトースト通知を表示する */
export function UndoToast() {
  const { undoState, clearUndo, performUndo } = useUndo();

  useEffect(() => {
    if (!undoState) return;

    const timer = setTimeout(clearUndo, TOAST_DURATION_MS);
    return () => clearTimeout(timer);
  }, [undoState, clearUndo]);

  if (!undoState) return null;

  async function handleUndo() {
    const success = await performUndo();
    if (success) {
      window.location.reload();
    }
  }

  return (
    <div className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-lg bg-gray-800 px-4 py-3 text-sm text-white shadow-lg">
      <span>{undoState.message}</span>
      <button
        onClick={handleUndo}
        className="rounded bg-white px-3 py-1 text-sm font-medium text-gray-800 hover:bg-gray-100"
      >
        元に戻す
      </button>
      <button
        onClick={clearUndo}
        className="text-gray-400 hover:text-white"
        aria-label="閉じる"
      >
        ✕
      </button>
    </div>
  );
}

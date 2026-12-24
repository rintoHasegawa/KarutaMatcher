'use client';

import { useEffect, useRef, type ReactNode } from 'react';

import { Button } from '@/components/ui/Button';

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  /** 本文（強調等のために要素も渡せる．<p> の中に出すため，ブロック要素は渡さない） */
  message: ReactNode;
  confirmLabel?: string;
  confirmVariant?: 'danger' | 'primary';
  cancelLabel?: string;
  /** 確定ボタンを押せなくする（確定に必要な情報の取得中等） */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** 確認ダイアログ（削除などの破壊的操作の前に表示する） */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '削除',
  confirmVariant = 'danger',
  cancelLabel = 'キャンセル',
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      dialog.showModal();
    } else {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog ref={dialogRef} className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-lg p-0 backdrop:bg-black/50" onClose={onCancel}>
      <div className="w-80 max-w-full p-6">
        <h2 className="mb-2 text-lg font-bold">{title}</h2>
        <p className="mb-6 text-sm text-gray-600">{message}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button variant={confirmVariant} onClick={onConfirm} disabled={confirmDisabled}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

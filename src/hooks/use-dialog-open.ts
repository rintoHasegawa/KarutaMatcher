'use client';

import { useEffect, useRef, type RefObject } from 'react';

/**
 * `<dialog>` を open の値に合わせてモーダルとして開閉するフック
 * @param open - 開いた状態にするか
 * @returns `<dialog>` の `ref` に渡す参照
 */
export function useDialogOpen(open: boolean): RefObject<HTMLDialogElement | null> {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // Esc 等でブラウザが先に閉じていることがあるため，実際の状態と違うときだけ操作する
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return dialogRef;
}

'use client';

import { useEffect, useRef, type RefObject, type SyntheticEvent } from 'react';

type DialogOpenProps = {
  ref: RefObject<HTMLDialogElement | null>;
  onClose: (event: SyntheticEvent<HTMLDialogElement>) => void;
};

/**
 * `<dialog>` を open の値に合わせてモーダルとして開閉するフック
 * @param open - 開いた状態にするか
 * @param onClose - 閉じたとき（Esc 等でブラウザが閉じたときを含む）に呼ぶ．open を false にする
 * @returns `<dialog>` にそのまま渡す props
 */
export function useDialogOpen(open: boolean, onClose: () => void): DialogOpenProps {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Esc 等でブラウザが先に閉じていることがあるため，実際の状態と違うときだけ操作する
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return {
    ref,
    onClose: (event) => {
      // close イベントは閉じてから少し遅れて届く．その間に開き直していたら，前に閉じたときのものなので
      // 無視する（受けると，開いたばかりのダイアログが閉じる．Issue #364）
      if (event.currentTarget.open) return;
      onClose();
    },
  };
}

'use client';

import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

import type { PairLossConfirm } from '../hooks/use-pair-loss-confirm';

/**
 * 参加者をまとめて変えると決めかけのペアが消えるときの確認．
 * 参加者の一覧のダイアログの子には置かない（React では閉じたイベントが親に伝わり，一覧まで閉じてしまう）
 */
export function PairLossConfirmDialog({ open, lostPairCount, onConfirm, onCancel }: PairLossConfirm) {
  return (
    <ConfirmDialog
      open={open}
      title="参加者を変更"
      message={
        lostPairCount > 0 ? (
          <>
            決めかけの対戦ペアが <span className="font-bold text-gray-900">{lostPairCount} 組</span>
            消えます。対戦の途中の状態は共有しているため、この画面を使っている全員に影響します。続けますか？
          </>
        ) : (
          '消えるペアはなくなりました。このまま参加者を変更しますか？'
        )
      }
      confirmLabel="変更する"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

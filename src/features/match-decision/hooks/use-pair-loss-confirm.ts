'use client';

import { useState } from 'react';

import { useMatchDraft } from '../contexts/match-draft-context';
import type { DraftAction } from '../utils/draft-actions';

/** 確認ダイアログ（PairLossConfirmDialog）に渡す状態 */
export type PairLossConfirm = {
  open: boolean;
  /** 今の下書きに適用すると消えるペアの数（開いている間に下書きが変わると追従する） */
  lostPairCount: number;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * 参加者をまとめて変える操作を，決めかけのペアが消えるときだけ確認してから送る．
 * 確認は操作の種類ごとに分けて持つ（出欠の取り込みを待つ間に別の確認を開いていても，中身が入れ替わらない）
 * @param run - 操作を送る関数
 */
export function usePairLossConfirm(run: (action: DraftAction) => void) {
  const { countLostPairs, clearLastCommit } = useMatchDraft();
  const [waiting, setWaiting] = useState<DraftAction | null>(null);

  // 通信を待った後に呼ばれても，その時点の最新の下書きで判定する（countLostPairs は描画時の値を閉じ込めない）
  const request = (action: DraftAction) => {
    if (countLostPairs(action) === 0) {
      run(action);
      return;
    }
    clearLastCommit();
    setWaiting(action);
  };

  const confirm: PairLossConfirm = {
    open: waiting !== null,
    lostPairCount: waiting ? countLostPairs(waiting) : 0,
    onConfirm: () => {
      if (waiting) run(waiting);
      setWaiting(null);
    },
    onCancel: () => setWaiting(null),
  };

  return { request, confirm };
}

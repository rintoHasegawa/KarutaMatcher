'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorAlert } from '@/components/ui/ErrorAlert';
import { ACTIVE_PLAYER_LABEL, INACTIVE_PLAYER_LABEL, PLAYER_BULK_MAX } from '@/constants/player';

type PlayerBulkActionsProps = {
  /** 選んでいる人数（0 なら操作を出さない） */
  count: number;
  submitting: boolean;
  /** 切り替えの失敗（無ければ null） */
  error: string | null;
  /** 確認の後に呼ぶ */
  onSetActive: (isActive: boolean) => Promise<void>;
  onClear: () => void;
};

/** 選んだ選手への操作（アクティブ・非アクティブの切り替え．実行の前に人数を確認する） */
export function PlayerBulkActions({ count, submitting, error, onSetActive, onClear }: PlayerBulkActionsProps) {
  /** 確認中の切り替え先（確認していなければ null） */
  const [target, setTarget] = useState<boolean | null>(null);
  const tooMany = count > PLAYER_BULK_MAX;
  const targetLabel = target ? ACTIVE_PLAYER_LABEL : INACTIVE_PLAYER_LABEL;

  async function handleConfirm() {
    if (target === null) return;
    await onSetActive(target);
    setTarget(null);
  }

  return (
    <>
      {/* 選んだ瞬間に表が下へずれないよう，表の後ろに置いて画面の下端に張り付ける */}
      <div className="sticky bottom-4 mt-4 flex flex-col gap-2">
        {/* 長い一覧の下の方で操作しても気づけるよう，失敗も操作の近くに出す */}
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {count > 0 && (
          <div
            role="group"
            aria-label="選んだ選手の操作"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-3 shadow-lg"
          >
            <p role="status" className="mr-2 text-sm font-medium text-gray-700">
              {count} 人を選択中
            </p>
            <Button variant="secondary" disabled={submitting || tooMany} onClick={() => setTarget(true)}>
              {ACTIVE_PLAYER_LABEL}にする
            </Button>
            <Button variant="secondary" disabled={submitting || tooMany} onClick={() => setTarget(false)}>
              {INACTIVE_PLAYER_LABEL}にする
            </Button>
            <Button variant="ghost" disabled={submitting} onClick={onClear}>
              選択を解除
            </Button>
            {tooMany && (
              <p className="text-sm text-amber-700">一度に変更できるのは {PLAYER_BULK_MAX} 人までです</p>
            )}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={target !== null}
        title={`${targetLabel}にする`}
        message={
          target
            ? `選んだ ${count} 人をアクティブにしますか？`
            : `選んだ ${count} 人を非アクティブにしますか？対戦決定の参加者の一覧に、最初は表示されなくなります。`
        }
        confirmLabel={submitting ? '変更中...' : `${targetLabel}にする`}
        confirmVariant="primary"
        // 確認中にほかの人が選手を削除すると，選んだ人数が減ることがある
        confirmDisabled={submitting || count === 0}
        onConfirm={handleConfirm}
        onCancel={() => setTarget(null)}
      />
    </>
  );
}

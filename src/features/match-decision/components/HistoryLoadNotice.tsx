'use client';

import { Button } from '@/components/ui/Button';
import { MATCH_HISTORY_LOAD_MESSAGES } from '@/constants/messages';

import type { HistoryLoad } from '../hooks/use-decision-history';

/** 組み合わせの計算に使う対戦履歴を取得できなかったときの警告と再試行 */
export function HistoryLoadNotice({ ready, failed, outdated = false, retrying, onRetry }: HistoryLoad) {
  if (!failed) return null;
  const staleMessage = outdated
    ? MATCH_HISTORY_LOAD_MESSAGES.reloadAfterSaveFailed
    : MATCH_HISTORY_LOAD_MESSAGES.refreshFailed;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-800"
    >
      <p>{ready ? staleMessage : MATCH_HISTORY_LOAD_MESSAGES.loadFailed}</p>
      <Button type="button" variant="secondary" onClick={onRetry} disabled={retrying} className="text-xs">
        {retrying ? '再試行中...' : '再試行'}
      </Button>
    </div>
  );
}

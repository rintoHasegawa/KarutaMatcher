'use client';

import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';

import { useMatchDraft } from '../contexts/match-draft-context';

/** 対戦決定の下書きの共有の状態（送れていない操作・切断・反映できなかった操作）を知らせる帯 */
export function MatchDraftNotice() {
  const { delayed, disconnected, unsupported, loadError, error } = useMatchDraft();

  const errors = [unsupported ? MATCH_DRAFT_MESSAGES.unsupported : null, loadError, error].filter(
    (message) => message !== null,
  );
  const warnings = [
    delayed ? MATCH_DRAFT_MESSAGES.delayed : null,
    disconnected ? MATCH_DRAFT_MESSAGES.disconnected : null,
  ].filter((message) => message !== null);

  if (errors.length === 0 && warnings.length === 0) return null;

  return (
    <div className={`${PAGE_CONTAINER_CLASS} space-y-2 pt-4`}>
      {errors.map((message) => (
        <p
          key={message}
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700"
        >
          {message}
        </p>
      ))}
      {warnings.map((message) => (
        <p
          key={message}
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800"
        >
          {message}
        </p>
      ))}
    </div>
  );
}

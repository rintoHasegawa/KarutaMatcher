'use client';

import { useState } from 'react';

import { ErrorAlert } from '@/components/ui/ErrorAlert';
import { AUTH_MESSAGES } from '@/constants/messages';
import { fetchRecords } from '@personal/lib/fetch-records';

import { ActionButton } from './ActionButton';

/** 記録を読めるかを確かめてから，ページを読み直すボタン（圏外で押しても今の案内を残す） */
export function ReloadButton({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function handleClick() {
    setPending(true);
    setFailed(false);
    const { status } = await fetchRecords();
    if (status !== 'error') {
      window.location.reload();
      return;
    }
    setFailed(true);
    setPending(false);
  }

  return (
    <div className="space-y-2">
      {failed && <ErrorAlert>{AUTH_MESSAGES.networkError}</ErrorAlert>}
      <ActionButton className="w-full" disabled={pending} onClick={handleClick}>
        {pending ? pendingLabel : label}
      </ActionButton>
    </div>
  );
}

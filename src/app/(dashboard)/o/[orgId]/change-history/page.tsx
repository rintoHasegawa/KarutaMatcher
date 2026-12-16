'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';

import { ChangeHistoryView } from '@/features/change-history/components/ChangeHistoryView';
import { isUuid } from '@/utils/uuid';

/** ?table=&record= があれば，その選手・対戦だけの履歴を表示する */
function ChangeHistoryContent() {
  const params = useSearchParams();
  const table = params.get('table');
  const recordId = params.get('record');
  const record = table && isUuid(recordId) ? { table, recordId } : null;
  return <ChangeHistoryView key={record ? `${table}:${recordId}` : 'all'} record={record} />;
}

export default function ChangeHistoryPage() {
  return (
    <Suspense fallback={<p className="py-8 text-center text-gray-500">読み込み中...</p>}>
      <ChangeHistoryContent />
    </Suspense>
  );
}

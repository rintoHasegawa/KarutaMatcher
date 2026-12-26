'use client';

import { useRecords } from '@personal/contexts/records-context';

import { EmptyMessage } from './EmptyMessage';

/** 対戦が 1 件も無いときのメッセージ（まだ無いのか，絞り込みで無いのかを分ける） */
export function NoMatches() {
  const { records } = useRecords();
  return (
    <EmptyMessage>
      {records.matches.length === 0
        ? 'まだ対戦の記録がありません。かるた会で対戦が記録されると、ここに表示されます。'
        : 'この条件の対戦はありません。かるた会や期間を変えてみてください。'}
    </EmptyMessage>
  );
}

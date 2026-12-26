'use client';

import { downloadCsv } from '@/utils/download-csv';
import { ActionButton } from '@personal/components/ActionButton';
import { useRecords } from '@personal/contexts/records-context';
import { buildRecordsCsv } from '@personal/utils/csv';

/** 自分の記録を CSV で保存するボタン（ブラウザの中で作り，どこにも送らない） */
export function CsvDownloadButton() {
  const { records } = useRecords();

  function handleDownload() {
    downloadCsv(`karuta-records-${records.today}.csv`, buildRecordsCsv(records));
  }

  return (
    <ActionButton
      variant="secondary"
      className="w-full"
      disabled={records.matches.length === 0 && records.rests.length === 0}
      onClick={handleDownload}
    >
      CSV で保存する
    </ActionButton>
  );
}

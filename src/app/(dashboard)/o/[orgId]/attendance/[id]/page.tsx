import { notFound } from 'next/navigation';

import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { AttendanceSheetView } from '@/features/attendance/components/AttendanceSheetView';
import { isUuid } from '@/utils/uuid';

export default async function AttendanceSheetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <AttendanceSheetView sheetId={id} />
    </div>
  );
}

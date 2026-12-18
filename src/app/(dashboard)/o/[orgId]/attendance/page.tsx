import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { AttendanceSheetsView } from '@/features/attendance/components/AttendanceSheetsView';

export default function AttendancePage() {
  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <AttendanceSheetsView />
    </div>
  );
}

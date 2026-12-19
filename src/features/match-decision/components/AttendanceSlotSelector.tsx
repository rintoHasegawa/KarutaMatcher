'use client';

import Link from 'next/link';

import { Button } from '@/components/ui/Button';
import { ATTENDANCE_ANSWER, ATTENDANCE_SOURCE } from '@/constants/attendance';
import { orgPath } from '@/constants/org';
import { useOrgId } from '@/contexts/org-context';
import type { AttendanceDay, AttendanceDaySlot } from '@/types/attendance';
import { newPlayerFromAttendancePath } from '@/utils/attendance-name';
import { formatJstDateTime } from '@/utils/jst-time';

type AttendanceSlotSelectorProps = {
  day: AttendanceDay;
  selectedChoiceId: string | null;
  refreshing: boolean;
  error: string | null;
  onSelect: (slot: AttendanceDaySlot | null) => void;
  onRefresh: () => void;
  /** 一致する選手がいない名前の「選手として登録」へ移る直前に呼ぶ（参加者の選択・時間帯を保存する） */
  onBeforeRegisterPlayer: () => void;
};

function slotLabel(slot: AttendanceDaySlot, showSheet: boolean): string {
  const yes = Object.values(slot.answers).filter((a) => a === ATTENDANCE_ANSWER.YES).length;
  const name = slot.timeLabel ?? slot.label;
  return `${showSheet ? `${slot.sheetTitle} ` : ''}${name}（○ ${yes} 人）`;
}

/**
 * 出欠（調整さん）の時間帯を選ぶ欄．選んだ時間帯で ○ の選手を参加者に選ぶ．
 * その日の候補を含む出欠表が無いときは出さない
 */
export function AttendanceSlotSelector({
  day,
  selectedChoiceId,
  refreshing,
  error,
  onSelect,
  onRefresh,
  onBeforeRegisterPlayer,
}: AttendanceSlotSelectorProps) {
  const orgId = useOrgId();
  const showSheet = day.sheets.length > 1;

  return (
    <section className="mb-4 rounded-lg border border-gray-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="attendance-slot" className="text-sm font-medium text-gray-700">
          出欠（調整さん）の時間帯
        </label>
        <select
          id="attendance-slot"
          value={selectedChoiceId ?? ''}
          onChange={(e) => onSelect(day.slots.find((s) => s.choiceId === e.target.value) ?? null)}
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
        >
          <option value="">使わない</option>
          {day.slots.map((slot) => (
            <option key={slot.choiceId} value={slot.choiceId}>
              {slotLabel(slot, showSheet)}
            </option>
          ))}
        </select>
        <Button variant="secondary" onClick={onRefresh} disabled={refreshing} className="text-xs">
          {refreshing ? '取り込み中...' : '最新を取り込む'}
        </Button>
      </div>
      <p className="mt-1 text-xs text-gray-500">
        時間帯を選ぶと ○ の選手を参加者に選びます（△ の選手は印が付くだけで、選びません）。
      </p>
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
      {day.sheets.map((sheet) => (
        <div key={sheet.id} className="mt-1 text-xs">
          {/* アプリの出欠表は回答がそのまま保存されるため，取り込み日時を出さない */}
          {sheet.source !== ATTENDANCE_SOURCE.APP && (
            <p className="text-gray-500">
              {showSheet && `${sheet.title}: `}最終取り込み {formatJstDateTime(sheet.fetchedAt)}
            </p>
          )}
          {sheet.refreshError && (
            <p className="text-amber-700">{sheet.refreshError}（前回取り込んだ内容を使っています）</p>
          )}
          {sheet.unmatchedNames.length > 0 && (
            <p className="text-amber-700">
              一致する選手がいない名前:{' '}
              {/* この画面は editor 以上だけが開ける（選手登録と同じ権限）ため，ロールで出し分けない */}
              {sheet.unmatchedNames.map((name, i) => (
                <span key={`${name}-${i}`}>
                  {i > 0 && '、'}
                  {name.trim() === '' ? (
                    name
                  ) : (
                    <Link
                      href={newPlayerFromAttendancePath(orgId, name, orgPath(orgId, '/matches'))}
                      onClick={onBeforeRegisterPlayer}
                      title={`${name} を選手として登録`}
                      className="underline"
                    >
                      {name}
                    </Link>
                  )}
                </span>
              ))}
              （名前を押すと選手として登録できます。登録済みの人は、
              {sheet.source !== ATTENDANCE_SOURCE.APP
                ? '調整さんの名前をアプリの選手名と同じに直してください。'
                : '出欠表の回答の名前をアプリの選手名と同じに直してください。'}
              <Link href={orgPath(orgId, `/attendance/${sheet.id}`)} className="underline">
                出欠表で確認
              </Link>
              ）
            </p>
          )}
          {sheet.ambiguousNames.length > 0 && (
            <p className="text-amber-700">
              同じ名前の選手が複数います: {sheet.ambiguousNames.join('、')}
              （どの選手か決められないため参加者に反映されません。調整さんの名前とアプリの選手名を区別できる名前に直してください。
              <Link href={orgPath(orgId, `/attendance/${sheet.id}`)} className="underline">
                出欠表で確認
              </Link>
              ）
            </p>
          )}
        </div>
      ))}
    </section>
  );
}

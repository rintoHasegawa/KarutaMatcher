'use client';

import Link from 'next/link';

import { Button } from '@/components/ui/Button';
import { RoleGuard } from '@/components/ui/RoleGuard';
import {
  ATTENDANCE_ANSWER,
  ATTENDANCE_ANSWER_MARKS,
  ATTENDANCE_SOURCE,
  type AttendanceAnswer,
} from '@/constants/attendance';
import { orgPath } from '@/constants/org';
import { useSession } from '@/contexts/auth-context';
import { useOrgId } from '@/contexts/org-context';
import { ORG_SETTINGS_ROLES, WRITE_ROLES } from '@/lib/auth/roles';
import type { AttendanceResponse } from '@/types/attendance';
import { newPlayerFromAttendancePath } from '@/utils/attendance-name';
import { saveAttendanceRegisterName } from '@/utils/attendance-register-name';
import { formatJstDateTime } from '@/utils/jst-time';

import { useAttendanceSheet } from '../hooks/use-attendance-sheet';

import { AppAttendanceSheetTools } from './AppAttendanceSheetTools';

const ANSWER_CLASSES: Record<AttendanceAnswer, string> = {
  [ATTENDANCE_ANSWER.NONE]: 'text-gray-300',
  [ATTENDANCE_ANSWER.YES]: 'font-bold text-green-700',
  [ATTENDANCE_ANSWER.MAYBE]: 'font-bold text-amber-700',
  [ATTENDANCE_ANSWER.NO]: 'text-gray-500',
};

function countAnswer(responses: AttendanceResponse[], position: number, answer: AttendanceAnswer): number {
  return responses.filter((r) => r.answers[position] === answer).length;
}

/** 出欠表 1 件の表示（候補 × 回答者の ○△× 表・選手に当たらなかった名前の警告） */
export function AttendanceSheetView({ sheetId }: { sheetId: string }) {
  const orgId = useOrgId();
  const session = useSession();
  // 選手登録と同じ権限（editor 以上）のときだけ「選手として登録」を出す
  const canRegisterPlayer = WRITE_ROLES.includes(session.role);
  const { sheet, loading, error, actionError, busy, refresh, update, regenerateLink, saveResponse, deleteResponse } =
    useAttendanceSheet(sheetId);

  const backLink = (
    <Link href={orgPath(orgId, '/attendance')} className="text-sm text-blue-600 hover:underline">
      ← 出欠表の一覧に戻る
    </Link>
  );

  if (!sheet) {
    return (
      <div className="space-y-4">
        {backLink}
        {loading ? <p className="text-gray-500">読み込み中...</p> : <p className="text-sm text-red-700">{error}</p>}
      </div>
    );
  }

  const unmatched = sheet.responses.filter((r) => r.status === 'unmatched');
  const ambiguous = sheet.responses.filter((r) => r.status === 'ambiguous');
  const comments = sheet.responses.filter((r) => r.comment);
  // アプリの出欠表（Issue #274）は回答が直接保存されるため，調整さんの取り込みの操作・案内を出さない
  const isApp = sheet.source === ATTENDANCE_SOURCE.APP;

  return (
    <div className="space-y-6">
      {backLink}

      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-gray-900">{sheet.title || '（名前なし）'}</h1>
          {!isApp && <p className="mt-1 text-xs text-gray-500">最終取り込み: {formatJstDateTime(sheet.fetchedAt)}</p>}
        </div>
        {sheet.sourceUrl && (
          <div className="flex flex-wrap gap-2">
            <a
              href={sheet.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md px-3 py-2 text-sm text-blue-600 hover:bg-blue-50"
            >
              調整さんで開く
            </a>
            <RoleGuard roles={WRITE_ROLES}>
              <Button variant="secondary" onClick={refresh} disabled={busy}>
                {busy ? '処理中...' : '最新を取り込む'}
              </Button>
            </RoleGuard>
          </div>
        )}
      </div>

      {actionError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {actionError}
        </p>
      )}

      {isApp && (
        <AppAttendanceSheetTools
          sheet={sheet}
          busy={busy}
          canManage={ORG_SETTINGS_ROLES.includes(session.role)}
          update={update}
          regenerateLink={regenerateLink}
          saveResponse={saveResponse}
          deleteResponse={deleteResponse}
        />
      )}

      {unmatched.length > 0 && (
        <div role="status" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="font-medium">一致する選手がいない名前があります: {unmatched.map((r) => r.name).join('、')}</p>
          <p className="mt-1">
            {isApp
              ? 'これらの人は対戦決定の参加者に反映されません。回答の名前は、選手のフルネーム（または読み）と同じときだけ選手に当たります。登録済みの選手なら、回答の名前を選手名と同じに直してください。'
              : 'これらの人は対戦決定の参加者に反映されません。調整さんの名前は、選手のフルネーム（または読み）と同じときだけ選手に当たります。調整さんで名前をアプリの選手名と同じに直してから「最新を取り込む」を押してください。'}
            {canRegisterPlayer && 'まだ選手に登録していない人は、下の「選手として登録」から登録できます。'}
          </p>
          {canRegisterPlayer && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {unmatched
                .filter((r) => r.name.trim() !== '')
                .map((r) => (
                  <li key={r.id}>
                    <Link
                      href={newPlayerFromAttendancePath(orgId, orgPath(orgId, `/attendance/${sheetId}`))}
                      onClick={() => saveAttendanceRegisterName(r.name)}
                      className="inline-block rounded-md border border-amber-300 bg-white px-2 py-1 text-xs text-amber-900 hover:bg-amber-100"
                    >
                      {r.name} を選手として登録
                    </Link>
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}

      {ambiguous.length > 0 && (
        <div role="status" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="font-medium">同じ名前の選手が複数います: {ambiguous.map((r) => r.name).join('、')}</p>
          <p className="mt-1">
            どの選手か決められないため、これらの人は対戦決定の参加者に反映されません。
            {isApp
              ? '回答の名前とアプリの選手名を、区別できる名前（例: 名前のあとに所属や学年を付ける）に直してください。'
              : '調整さんの名前とアプリの選手名を、区別できる名前（例: 名前のあとに所属や学年を付ける）に直してから「最新を取り込む」を押してください。'}
          </p>
        </div>
      )}

      <section>
        <h2 className="mb-2 text-base font-semibold text-gray-800">出欠</h2>
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="sticky left-0 bg-gray-50 px-3 py-2 text-left font-medium whitespace-nowrap text-gray-700">候補</th>
                <th className="px-2 py-2 font-medium text-green-700">○</th>
                <th className="px-2 py-2 font-medium text-amber-700">△</th>
                {sheet.responses.map((r) => (
                  <th
                    key={r.id}
                    scope="col"
                    className={`px-2 py-2 font-medium whitespace-nowrap ${r.status === 'matched' ? 'text-gray-700' : 'text-amber-700'}`}
                  >
                    {r.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.choices.map((choice) => (
                <tr key={choice.id} className="border-t border-gray-100">
                  <th scope="row" className="sticky left-0 bg-white px-3 py-1.5 text-left font-normal whitespace-nowrap text-gray-800">
                    {choice.label}
                    {choice.date === null && (
                      <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">日付不明</span>
                    )}
                  </th>
                  <td className="px-2 py-1.5 text-center">{countAnswer(sheet.responses, choice.position, ATTENDANCE_ANSWER.YES)}</td>
                  <td className="px-2 py-1.5 text-center">{countAnswer(sheet.responses, choice.position, ATTENDANCE_ANSWER.MAYBE)}</td>
                  {sheet.responses.map((r) => {
                    const answer = (r.answers[choice.position] ?? ATTENDANCE_ANSWER.NONE) as AttendanceAnswer;
                    return (
                      <td key={r.id} className={`px-2 py-1.5 text-center ${ANSWER_CLASSES[answer]}`}>
                        {ATTENDANCE_ANSWER_MARKS[answer]}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {sheet.choices.some((c) => c.date === null) && (
          <p className="mt-2 text-xs text-amber-700">
            「日付不明」の候補は日付を読み取れなかったため、対戦決定の参加者選択には出ません（調整さんで候補を「12/2(水) 18:00-19:30」の形に直すと読み取れます）。
          </p>
        )}
      </section>

      {comments.length > 0 && (
        <section>
          <h2 className="mb-2 text-base font-semibold text-gray-800">コメント</h2>
          <ul className="space-y-1 rounded-lg border border-gray-200 bg-white p-3 text-sm">
            {comments.map((r) => (
              <li key={r.id}>
                <span className="font-medium text-gray-800">{r.name}</span>
                <span className="ml-2 whitespace-pre-wrap text-gray-600">{r.comment}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

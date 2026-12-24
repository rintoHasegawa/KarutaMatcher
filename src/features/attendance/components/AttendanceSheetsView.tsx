'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { RoleGuard } from '@/components/ui/RoleGuard';
import { ATTENDANCE_SOURCE, type AttendanceSource } from '@/constants/attendance';
import { orgPath } from '@/constants/org';
import { useOrgId } from '@/contexts/org-context';
import { ORG_SETTINGS_ROLES, WRITE_ROLES } from '@/lib/auth/roles';
import { formatJstDateTime } from '@/utils/jst-time';

import { useAttendanceSheets } from '../hooks/use-attendance-sheets';

import { AppAttendanceSheetForm, type AppAttendanceSheetFormValue } from './AppAttendanceSheetForm';

function formatPeriod(first: string | null, last: string | null): string {
  if (!first || !last) return '日付不明';
  const f = first.replaceAll('-', '/');
  const l = last.replaceAll('-', '/');
  return f === l ? f : `${f}〜${l}`;
}

/** 出欠表の一覧（アプリの出欠表の作成・調整さんの出欠表の登録・削除・取り込み直し） */
export function AttendanceSheetsView() {
  const orgId = useOrgId();
  const { sheets, loading, error, actionError, busyId, register, createApp, remove, refresh } = useAttendanceSheets();
  const [url, setUrl] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string; source?: AttendanceSource } | null>(
    null,
  );

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    if (busyId) return;
    if (await register(url)) setUrl('');
  };

  const handleCreate = async ({ title, choices }: AppAttendanceSheetFormValue) => {
    if (busyId) return;
    if (await createApp(title, choices)) setCreating(false);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    await remove(target.id);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-gray-900">出欠</h1>
        <p className="mt-1 text-sm text-gray-600">
          アプリで出欠表を作って回答用 URL を共有するか、調整さんの出欠表を登録すると、対戦決定の参加者選択で ○ の選手が最初から選ばれます。
        </p>
      </div>

      <RoleGuard roles={ORG_SETTINGS_ROLES}>
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          {creating ? (
            <>
              <h2 className="mb-3 text-base font-semibold text-gray-800">アプリで出欠表を作る</h2>
              <AppAttendanceSheetForm
                submitLabel="作成して回答用 URL を発行"
                submitting={busyId === 'new-app'}
                onSubmit={handleCreate}
                onCancel={() => setCreating(false)}
              />
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-gray-700">
                練習の日付を候補にした出欠表を作り、回答用 URL を LINE 等で共有します（回答する人はログイン不要）。
              </p>
              <Button onClick={() => setCreating(true)} disabled={busyId !== null}>
                アプリで出欠表を作る
              </Button>
            </div>
          )}
        </div>

        <form onSubmit={handleRegister} className="rounded-lg border border-gray-200 bg-white p-4">
          <label htmlFor="chouseisan-url" className="text-sm font-medium text-gray-700">
            調整さんの出欠表の URL
          </label>
          <div className="mt-1 flex flex-wrap gap-2">
            <div className="min-w-0 flex-1">
              <Input
                id="chouseisan-url"
                type="url"
                placeholder="https://chouseisan.com/s?h=..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="w-full"
              />
            </div>
            <Button type="submit" disabled={busyId !== null || url.trim() === ''}>
              {busyId === 'new' ? '取り込み中...' : '登録して取り込む'}
            </Button>
          </div>
          <p className="mt-2 text-xs text-gray-500">
            調整さんの名前は、選手のフルネーム（または読み）と一致すると自動で選手に当てます（同じ名前の選手が複数いるときは当てません）。
          </p>
        </form>
      </RoleGuard>

      {actionError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {actionError}
        </p>
      )}

      {loading && sheets.length === 0 ? (
        <p className="text-gray-500">読み込み中...</p>
      ) : error ? (
        <p className="text-sm text-red-700">{error}</p>
      ) : sheets.length === 0 ? (
        <p className="text-sm text-gray-500">登録されている出欠表はありません。</p>
      ) : (
        <ul className="space-y-3">
          {sheets.map((sheet) => (
            <li key={sheet.id} className="rounded-lg border border-gray-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    href={orgPath(orgId, `/attendance/${sheet.id}`)}
                    className="font-medium text-blue-700 hover:underline"
                  >
                    {sheet.title || '（名前なし）'}
                  </Link>
                  <p className="mt-1 text-sm text-gray-600">
                    {formatPeriod(sheet.firstDate, sheet.lastDate)}・候補 {sheet.choiceCount} 件・回答 {sheet.respondentCount} 人
                  </p>
                  {sheet.unmatchedCount > 0 && (
                    <p className="mt-1 text-sm text-amber-700">
                      選手に当たっていない名前が {sheet.unmatchedCount} 人あります
                    </p>
                  )}
                  {sheet.source === ATTENDANCE_SOURCE.APP ? (
                    <p className="mt-1 text-xs text-gray-500">アプリで回答を集める出欠表</p>
                  ) : (
                    <p className="mt-1 text-xs text-gray-500">最終取り込み: {formatJstDateTime(sheet.fetchedAt)}</p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {sheet.sourceUrl && (
                    <>
                      <a
                        href={sheet.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-md px-3 py-2 text-sm text-blue-600 hover:bg-blue-50"
                      >
                        調整さんで開く
                      </a>
                      <RoleGuard roles={WRITE_ROLES}>
                        <Button variant="secondary" onClick={() => refresh(sheet.id)} disabled={busyId !== null}>
                          {busyId === sheet.id ? '取り込み中...' : '最新を取り込む'}
                        </Button>
                      </RoleGuard>
                    </>
                  )}
                  <RoleGuard roles={ORG_SETTINGS_ROLES}>
                    <Button
                      variant="ghost"
                      onClick={() => setDeleteTarget({ id: sheet.id, title: sheet.title, source: sheet.source })}
                      disabled={busyId !== null}
                    >
                      削除
                    </Button>
                  </RoleGuard>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="出欠表を削除"
        message={
          deleteTarget?.source === ATTENDANCE_SOURCE.APP
            ? `「${deleteTarget.title}」と、集めた回答を削除します。回答用 URL も使えなくなります。`
            : `「${deleteTarget?.title ?? ''}」をこのアプリから削除します（調整さんの出欠表は消えません）。`
        }
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

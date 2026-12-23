'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { AttendanceResponse, AttendanceSheetDetail } from '@/types/attendance';
import { answersByChoiceId, type AnswerInput, type AppChoiceInput } from '@/utils/attendance-choice';

import { useAttendancePlayerNames } from '../hooks/use-attendance-player-names';

import { AppAttendanceSheetForm } from './AppAttendanceSheetForm';
import { AttendanceAnswerForm } from './AttendanceAnswerForm';

type AppAttendanceSheetToolsProps = {
  sheet: AttendanceSheetDetail;
  busy: boolean;
  /** 出欠表の編集・URL の発行し直し・回答の修正と削除ができる（master 以上） */
  canManage: boolean;
  update: (title: string, choices: AppChoiceInput[]) => Promise<boolean>;
  regenerateLink: () => Promise<boolean>;
  saveResponse: (responseId: string, input: AnswerInput) => Promise<boolean>;
  deleteResponse: (responseId: string) => Promise<boolean>;
};

type ResponseEditFormProps = {
  choices: AttendanceSheetDetail['choices'];
  response: AttendanceResponse;
  submitting: boolean;
  onSubmit: (input: AnswerInput) => void;
  onCancel: () => void;
};

/** 回答を直すフォーム．選手名は使うときだけ読めばよいため，フォームを開いたときに読む */
function ResponseEditForm({ choices, response, submitting, onSubmit, onCancel }: ResponseEditFormProps) {
  const { playerNames, error } = useAttendancePlayerNames();
  return (
    <>
      {error && <p className="mb-2 text-xs text-amber-700">{error}</p>}
      <AttendanceAnswerForm
        choices={choices}
        playerNames={playerNames}
        initial={{
          name: response.name,
          comment: response.comment,
          answers: answersByChoiceId(choices, response.answers),
        }}
        submitLabel="保存"
        submitting={submitting}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    </>
  );
}

/**
 * アプリの出欠表の操作（Issue #274）．
 * 回答用 URL の表示・コピー（editor 以上．API が editor 以上にだけ URL を返す），
 * 出欠表の編集・URL の発行し直し・回答の修正と削除（master 以上）
 */
export function AppAttendanceSheetTools({
  sheet,
  busy,
  canManage,
  update,
  regenerateLink,
  saveResponse,
  deleteResponse,
}: AppAttendanceSheetToolsProps) {
  const [editingSheet, setEditingSheet] = useState(false);
  const [editingResponseId, setEditingResponseId] = useState<string | null>(null);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // 画面を開いている端末のオリジンで URL を作る（staging・本番・ローカルで同じ表示になる）
  const answerUrl =
    sheet.answerPath && typeof window !== 'undefined' ? `${window.location.origin}${sheet.answerPath}` : null;

  const copy = async () => {
    if (!answerUrl) return;
    try {
      await navigator.clipboard.writeText(answerUrl);
      setCopied(true);
    } catch {
      // クリップボードが使えない端末では，表示した URL を手で選んでコピーしてもらう
      setCopied(false);
    }
  };

  const editingResponse = sheet.responses.find((r) => r.id === editingResponseId) ?? null;

  return (
    <div className="space-y-4">
      {answerUrl && (
        <section className="rounded-lg border border-blue-200 bg-blue-50 p-4">
          <h2 className="text-sm font-semibold text-blue-900">回答用 URL</h2>
          <p className="mt-1 text-xs text-blue-900">
            LINE 等で共有してください。URL を知っている人は、ログインせずに名前を入力して回答でき、全員の回答を見られます。
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly
              value={answerUrl}
              aria-label="回答用 URL"
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded-md border border-blue-200 bg-white px-3 py-2 text-sm"
            />
            <Button type="button" variant="secondary" onClick={copy}>
              {copied ? 'コピーしました' : 'コピー'}
            </Button>
            <a
              href={answerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md px-3 py-2 text-sm text-blue-600 hover:bg-blue-100"
            >
              開く
            </a>
            {canManage && (
              <Button type="button" variant="ghost" onClick={() => setConfirmRegenerate(true)} disabled={busy}>
                URL を作り直す
              </Button>
            )}
          </div>
        </section>
      )}
      {!sheet.answerPath && canManage && (
        <section className="rounded-lg border border-gray-200 bg-white p-4 text-sm">
          <p className="text-gray-700">回答用 URL がまだありません。</p>
          <Button type="button" className="mt-2" onClick={() => regenerateLink()} disabled={busy}>
            回答用 URL を発行
          </Button>
        </section>
      )}

      {canManage && (
        <section className="rounded-lg border border-gray-200 bg-white p-4">
          {editingSheet ? (
            <>
              <h2 className="mb-3 text-base font-semibold text-gray-800">出欠表を編集</h2>
              <AppAttendanceSheetForm
                initial={{
                  title: sheet.title,
                  choices: sheet.choices
                    .filter((c): c is typeof c & { date: string } => c.date !== null)
                    .map((c) => ({ id: c.id, date: c.date, timeLabel: c.timeLabel })),
                }}
                submitLabel="保存"
                submitting={busy}
                onSubmit={async ({ title, choices }) => {
                  if (await update(title, choices)) setEditingSheet(false);
                }}
                onCancel={() => setEditingSheet(false)}
              />
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-gray-700">名前・候補（日付と時間帯）を変えられます。</p>
              <Button type="button" variant="secondary" onClick={() => setEditingSheet(true)} disabled={busy}>
                出欠表を編集
              </Button>
            </div>
          )}
        </section>
      )}

      {canManage && sheet.responses.length > 0 && (
        <section className="rounded-lg border border-gray-200 bg-white p-4">
          <h2 className="text-base font-semibold text-gray-800">回答の修正・削除</h2>
          <p className="mt-1 text-xs text-gray-500">
            回答用 URL からは他の人の名前でも回答できます。間違った回答・いたずらの回答はここで直すか削除してください（変更履歴に残ります）。
          </p>
          {editingResponse ? (
            <div className="mt-3">
              <p className="mb-2 text-sm font-medium text-gray-800">{editingResponse.name} さんの回答を直す</p>
              <ResponseEditForm
                key={editingResponse.id}
                choices={sheet.choices}
                response={editingResponse}
                submitting={busy}
                onSubmit={async (input) => {
                  if (await saveResponse(editingResponse.id, input)) setEditingResponseId(null);
                }}
                onCancel={() => setEditingResponseId(null)}
              />
            </div>
          ) : (
            <ul className="mt-3 flex flex-wrap gap-2">
              {sheet.responses.map((r) => (
                <li key={r.id} className="flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-sm">
                  <span className="text-gray-800">{r.name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="px-2 py-1 text-xs"
                    onClick={() => setEditingResponseId(r.id)}
                    disabled={busy}
                  >
                    直す
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="px-2 py-1 text-xs"
                    onClick={() => setDeleteTarget({ id: r.id, name: r.name })}
                    disabled={busy}
                  >
                    削除
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <ConfirmDialog
        open={confirmRegenerate}
        title="回答用 URL を作り直す"
        message="新しい URL を発行します。今の URL は使えなくなるので、新しい URL を共有し直してください（集めた回答は消えません）。"
        confirmLabel="作り直す"
        onConfirm={async () => {
          setConfirmRegenerate(false);
          setCopied(false);
          await regenerateLink();
        }}
        onCancel={() => setConfirmRegenerate(false)}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        title="回答を削除"
        message={`${deleteTarget?.name ?? ''} さんの回答を削除します。`}
        onConfirm={async () => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target) await deleteResponse(target.id);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import type { AttendanceResponse, AttendanceSheetDetail } from '@/types/attendance';
import { answersByChoiceId, type AnswerInput } from '@/utils/attendance-choice';

import { useAttendancePlayerNames } from '../hooks/use-attendance-player-names';

import { AttendanceAnswerForm } from './AttendanceAnswerForm';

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

/** 削除の確認の対象の回答 */
export type ResponseDeleteTarget = { id: string; name: string };

type ResponseEditSectionProps = {
  sheet: AttendanceSheetDetail;
  busy: boolean;
  canManage: boolean;
  saveResponse: (responseId: string, input: AnswerInput) => Promise<boolean>;
  onDelete: (target: ResponseDeleteTarget) => void;
};

/** 集めた回答を直す・削除する欄（master 以上．削除の確認は呼び出し側で出す） */
export function ResponseEditSection({ sheet, busy, canManage, saveResponse, onDelete }: ResponseEditSectionProps) {
  const [editingResponseId, setEditingResponseId] = useState<string | null>(null);
  const editingResponse = sheet.responses.find((r) => r.id === editingResponseId) ?? null;

  // 欄を出さない間も編集中の状態を保つため，呼び出し側ではなくここで出し分ける
  if (!canManage || sheet.responses.length === 0) return null;

  return (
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
                onClick={() => onDelete({ id: r.id, name: r.name })}
                disabled={busy}
              >
                削除
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

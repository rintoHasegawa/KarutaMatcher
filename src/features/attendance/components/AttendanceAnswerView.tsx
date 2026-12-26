'use client';

import { useState } from 'react';

import { ErrorAlert } from '@/components/ui/ErrorAlert';
import { ATTENDANCE_ANSWER, ATTENDANCE_ANSWER_MARKS, type AttendanceAnswer } from '@/constants/attendance';
import type { PublicAttendanceSheet } from '@/types/attendance';
import { answersByChoiceId, type AnswerInput } from '@/utils/attendance-choice';

import { useAttendanceAnswer } from '../hooks/use-attendance-answer';

import { AttendanceAnswerForm } from './AttendanceAnswerForm';

const ANSWER_CLASSES: Record<AttendanceAnswer, string> = {
  [ATTENDANCE_ANSWER.NONE]: 'text-gray-300',
  [ATTENDANCE_ANSWER.YES]: 'font-bold text-green-700',
  [ATTENDANCE_ANSWER.MAYBE]: 'font-bold text-amber-700',
  [ATTENDANCE_ANSWER.NO]: 'text-gray-500',
};

type AttendanceAnswerViewProps = {
  token: string;
  initialSheet: PublicAttendanceSheet;
};

/**
 * 回答用ページ（ログイン不要）の本体．出欠表の名前・全員の回答の表・回答フォームを出す．
 * 表の名前を押すと，その人の回答をフォームに入れて直せる（調整さんと同じく，URL を知っている人は誰の回答でも直せる）
 */
export function AttendanceAnswerView({ token, initialSheet }: AttendanceAnswerViewProps) {
  const { sheet, submitting, error, clearError, submit } = useAttendanceAnswer(token, initialSheet);
  // フォームに入れている回答（新しい回答は target が null）．key を変えるとフォームを作り直す
  const [editing, setEditing] = useState<{
    key: string;
    target: { responseId: string; initial: AnswerInput } | null;
  }>({ key: 'new', target: null });
  const [done, setDone] = useState<string | null>(null);

  const startEdit = (responseId: string) => {
    const r = sheet.responses.find((x) => x.id === responseId);
    if (!r) return;
    setDone(null);
    clearError();
    setEditing({
      key: responseId,
      target: {
        responseId,
        initial: { name: r.name, comment: r.comment, answers: answersByChoiceId(sheet.choices, r.answers) },
      },
    });
  };

  const cancelEdit = () => {
    clearError();
    setEditing({ key: `new-${Date.now()}`, target: null });
  };

  const handleSubmit = async (input: AnswerInput) => {
    const responseId = editing.target?.responseId ?? null;
    const result = await submit(input, responseId);
    if (result === 'saved') {
      setDone(`${input.name} さんの回答を保存しました。`);
      setEditing({ key: `new-${Date.now()}`, target: null });
    } else if (result === 'response_gone') {
      // 新しい回答として送り直せるようにする．key は変えない（フォームを作り直すと入力が消える）
      // 送信中に別の人の名前を押していたら，その編集はそのまま続ける
      setEditing((prev) => (prev.target?.responseId === responseId ? { ...prev, target: null } : prev));
    }
  };

  const count = (position: number, answer: AttendanceAnswer) =>
    sheet.responses.filter((r) => (r.answers[position] ?? ATTENDANCE_ANSWER.NONE) === answer).length;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-gray-600">{sheet.orgName}</p>
        <h1 className="text-xl font-bold text-gray-900">{sheet.title || '（名前なし）'}</h1>
        <p className="mt-1 text-sm text-gray-600">
          候補ごとに ○（参加）・△（未定）・×（不参加）を選んで回答してください。回答は、この URL を知っている人に表示されます。
        </p>
      </div>

      {sheet.choices.length === 0 ? (
        <p className="text-sm text-gray-500">候補がありません。</p>
      ) : (
        <section className="rounded-lg border border-gray-200 bg-white p-4">
          <h2 className="mb-3 text-base font-semibold text-gray-800">
            {editing.target ? `${editing.target.initial.name} さんの回答を直す` : '回答する'}
          </h2>
          {done && (
            <p role="status" className="mb-3 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
              {done}
            </p>
          )}
          {error && <ErrorAlert className="mb-3">{error}</ErrorAlert>}
          <AttendanceAnswerForm
            key={editing.key}
            choices={sheet.choices}
            playerNames={sheet.playerNames}
            initial={editing.target?.initial}
            submitLabel="回答する"
            submitting={submitting}
            onSubmit={handleSubmit}
            onCancel={editing.target ? cancelEdit : undefined}
          />
        </section>
      )}

      <section>
        <h2 className="mb-2 text-base font-semibold text-gray-800">みんなの回答（{sheet.responses.length} 人）</h2>
        {sheet.responses.length === 0 ? (
          <p className="text-sm text-gray-500">まだ回答はありません。</p>
        ) : (
          <>
            <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="sticky left-0 bg-gray-50 px-3 py-2 text-left font-medium whitespace-nowrap text-gray-700">
                      候補
                    </th>
                    <th className="px-2 py-2 font-medium text-green-700">○</th>
                    <th className="px-2 py-2 font-medium text-amber-700">△</th>
                    {sheet.responses.map((r) => (
                      <th key={r.id} scope="col" className="px-2 py-2 font-medium whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => startEdit(r.id)}
                          title={`${r.name} さんの回答を直す`}
                          className="text-blue-700 hover:underline"
                        >
                          {r.name}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.choices.map((choice) => (
                    <tr key={choice.id} className="border-t border-gray-100">
                      <th scope="row" className="sticky left-0 bg-white px-3 py-1.5 text-left font-normal whitespace-nowrap text-gray-800">
                        {choice.label}
                      </th>
                      <td className="px-2 py-1.5 text-center">{count(choice.position, ATTENDANCE_ANSWER.YES)}</td>
                      <td className="px-2 py-1.5 text-center">{count(choice.position, ATTENDANCE_ANSWER.MAYBE)}</td>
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
            <p className="mt-1 text-xs text-gray-500">名前を押すと、その人の回答を直せます。</p>
          </>
        )}
      </section>

      {sheet.responses.some((r) => r.comment) && (
        <section>
          <h2 className="mb-2 text-base font-semibold text-gray-800">コメント</h2>
          <ul className="space-y-1 rounded-lg border border-gray-200 bg-white p-3 text-sm">
            {sheet.responses
              .filter((r) => r.comment)
              .map((r) => (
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

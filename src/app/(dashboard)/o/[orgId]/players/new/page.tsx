'use client';

import { Suspense, useState, useSyncExternalStore } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import { FROM_ATTENDANCE_PARAM, FROM_ATTENDANCE_VALUE, RETURN_TO_PARAM } from '@/constants/attendance';
import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { useOrgId } from '@/contexts/org-context';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { PlayerForm } from '@/features/player-management/components/PlayerForm';
import { useGradeOptions } from '@/features/player-management/hooks/use-grade-options';
import { usePlayerForm } from '@/features/player-management/hooks/use-player-form';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';
import { clearAttendanceRegisterName, readAttendanceRegisterName } from '@/utils/attendance-register-name';
import { safeOrgReturnPath } from '@/utils/return-path';

const LOADING = <p className="py-8 text-center text-gray-500">読み込み中...</p>;

const subscribeNothing = () => () => {};

type NewPlayerContentProps = {
  /** 出欠の名前から来たか（保存された名前を使うか） */
  fromAttendance: boolean;
};

/**
 * 選手登録フォーム．
 * 出欠表で一致する選手がいなかった名前から来たときは，保存された名前を名前の欄に最初から入れ，
 * 登録の直後にその名前の出欠の回答を照合し直す（登録した名前・読みが調整さんの名前と一致するときだけ当たる）．?returnTo= があれば登録・キャンセルの後にそこへ戻る
 */
function NewPlayerContent({ fromAttendance }: NewPlayerContentProps) {
  const router = useRouter();
  const orgId = useOrgId();
  const searchParams = useSearchParams();
  // 登録・キャンセルで保存を消した後も，画面が移るまで表示を変えないよう最初の 1 回だけ読む
  const [attendanceName] = useState(() => (fromAttendance ? readAttendanceRegisterName() : null));
  const backPath = safeOrgReturnPath(searchParams.get(RETURN_TO_PARAM), orgId) ?? orgPath(orgId, '/players');
  const isRedirecting = useViewerRedirect('/players');
  const { gradeOptions } = useGradeOptions();
  // 名前の欄は空白を入力できない（PlayerForm と同じ）ため，調整さんの名前の空白は除いて入れる．
  // 照合は空白の有無を区別しないので，除いても調整さんの名前に当たる
  const {
    formData,
    errors,
    submitting,
    submitError,
    beginSubmit,
    endSubmit,
    failSubmit,
    updateField,
    validate,
  } = usePlayerForm(attendanceName ? { name: attendanceName.replace(/\s/g, '') } : undefined);

  /** 渡された名前を消して，元の画面へ戻る */
  function leave() {
    if (fromAttendance) clearAttendanceRegisterName();
    router.push(backPath);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // 連打で POST が複数回飛ぶと同じ選手が重複登録されるため、送信中は以降の送信を無視する
    if (!beginSubmit()) return;

    if (!validate()) {
      endSubmit();
      return;
    }

    try {
      const res = await apiFetch('/api/players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          nameKana: formData.nameKana,
          rank: formData.rank,
          gradeOptionId: formData.gradeOptionId || null,
          isGuest: formData.isGuest,
          isActive: formData.isActive,
          guestOrgName: formData.guestOrgName,
          ...(attendanceName && { attendanceName }),
        }),
      });

      if (!res.ok) {
        failSubmit(await readApiErrorMessage(res, PLAYER_MESSAGES.createFailed));
        return;
      }

      // 成功時は endSubmit しない（遷移が完了するまでボタンを無効のままにする）
      leave();
    } catch (error) {
      console.error('Failed to create player:', error);
      failSubmit(AUTH_MESSAGES.networkError);
    }
  }

  if (isRedirecting) return null;

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      {/* 入力欄が横に伸びすぎないよう狭い幅に止め、見出しごと画面の中央に置く */}
      <div className="mx-auto max-w-lg">
        <h1 className="mb-6 text-2xl font-bold">選手登録</h1>
        {attendanceName && (
          <p className="mb-4 break-words text-sm text-gray-600">
            出欠表（調整さん）の「{attendanceName}」を選手として登録します。名前（または読み）が調整さんの名前と同じなら、この名前の出欠がこの選手に当たります。
            名前を変えると出欠に当たりません。その場合（名前が長くて入らないときを含む）は、調整さん側の名前も登録する名前と同じに直してください。
          </p>
        )}
        <PlayerForm
          formData={formData}
          errors={errors}
          gradeOptions={gradeOptions}
          submitting={submitting}
          submitError={submitError}
          submitLabel="登録"
          onSubmit={handleSubmit}
          onCancel={leave}
          onFieldChange={updateField}
        />
      </div>
    </div>
  );
}

/** 出欠から来たときは，サーバーでは読めない sessionStorage を使うため，ブラウザで動き始めてからフォームを出す */
function NewPlayerEntry() {
  const fromAttendance = useSearchParams().get(FROM_ATTENDANCE_PARAM) === FROM_ATTENDANCE_VALUE;
  const isClient = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  if (fromAttendance && !isClient) return LOADING;
  return <NewPlayerContent key={String(fromAttendance)} fromAttendance={fromAttendance} />;
}

export default function NewPlayerPage() {
  return (
    <Suspense fallback={LOADING}>
      <NewPlayerEntry />
    </Suspense>
  );
}

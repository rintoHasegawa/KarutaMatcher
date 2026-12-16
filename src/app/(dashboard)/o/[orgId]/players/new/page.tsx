'use client';

import { useRouter } from 'next/navigation';

import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { useOrgId } from '@/contexts/org-context';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { PlayerForm } from '@/features/player-management/components/PlayerForm';
import { useGradeOptions } from '@/features/player-management/hooks/use-grade-options';
import { usePlayerForm } from '@/features/player-management/hooks/use-player-form';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

export default function NewPlayerPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/players');
  const { gradeOptions } = useGradeOptions();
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
  } = usePlayerForm();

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
        }),
      });

      if (!res.ok) {
        failSubmit(await readApiErrorMessage(res, PLAYER_MESSAGES.createFailed));
        return;
      }

      // 成功時は endSubmit しない（遷移が完了するまでボタンを無効のままにする）
      router.push(orgPath(orgId, '/players'));
    } catch (error) {
      console.error('Failed to create player:', error);
      failSubmit(AUTH_MESSAGES.networkError);
    }
  }

  if (isRedirecting) return null;

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <h1 className="mb-6 text-2xl font-bold">選手登録</h1>
      {/* フォームは入力欄が横に伸びすぎないよう狭い幅に止める（左端はヘッダーにそろえる） */}
      <div className="max-w-lg">
        <PlayerForm
          formData={formData}
          errors={errors}
          gradeOptions={gradeOptions}
          submitting={submitting}
          submitError={submitError}
          submitLabel="登録"
          onSubmit={handleSubmit}
          onCancel={() => router.push(orgPath(orgId, '/players'))}
          onFieldChange={updateField}
        />
      </div>
    </div>
  );
}

'use client';

import { useRouter } from 'next/navigation';

import { orgPath } from '@/constants/org';
import { useOrgId } from '@/contexts/org-context';
import { apiFetch } from '@/lib/api/client';
import { PlayerForm } from '@/features/player-management/components/PlayerForm';
import { useGradeOptions } from '@/features/player-management/hooks/use-grade-options';
import { usePlayerForm } from '@/features/player-management/hooks/use-player-form';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

export default function NewPlayerPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/players');
  const { gradeOptions } = useGradeOptions();
  const { formData, errors, submitting, beginSubmit, endSubmit, updateField, validate } =
    usePlayerForm();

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
          guestOrgName: formData.guestOrgName,
        }),
      });

      if (!res.ok) {
        endSubmit();
        return;
      }

      // 成功時は endSubmit しない（遷移が完了するまでボタンを無効のままにする）
      router.push(orgPath(orgId, '/players'));
    } catch (error) {
      console.error('Failed to create player:', error);
      endSubmit();
    }
  }

  if (isRedirecting) return null;

  return (
    <div className="mx-auto max-w-lg px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold">選手登録</h1>
      <PlayerForm
        formData={formData}
        errors={errors}
        gradeOptions={gradeOptions}
        submitting={submitting}
        submitLabel="登録"
        onSubmit={handleSubmit}
        onCancel={() => router.push(orgPath(orgId, '/players'))}
        onFieldChange={updateField}
      />
    </div>
  );
}

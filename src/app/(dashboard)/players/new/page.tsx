'use client';

import { useRouter } from 'next/navigation';

import { useSession } from '@/contexts/auth-context';
import { PlayerForm } from '@/features/player-management/components/PlayerForm';
import { useGradeOptions } from '@/features/player-management/hooks/use-grade-options';
import { usePlayerForm } from '@/features/player-management/hooks/use-player-form';

export default function NewPlayerPage() {
  const router = useRouter();
  const session = useSession();
  if (session.role === 'viewer') { router.replace('/players'); return null; }
  const { gradeOptions } = useGradeOptions();
  const { formData, errors, submitting, setSubmitting, updateField, validate } = usePlayerForm();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;

    setSubmitting(true);
    const res = await fetch('/api/players', {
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

    setSubmitting(false);

    if (res.ok) {
      router.push('/players');
    }
  }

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
        onCancel={() => router.push('/players')}
        onFieldChange={updateField}
      />
    </div>
  );
}

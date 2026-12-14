'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { orgPath } from '@/constants/org';
import type { Rank } from '@/constants/rank';
import { useOrgId } from '@/contexts/org-context';
import { PlayerForm } from '@/features/player-management/components/PlayerForm';
import { useGradeOptions } from '@/features/player-management/hooks/use-grade-options';
import { usePlayerForm } from '@/features/player-management/hooks/use-player-form';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

export default function EditPlayerPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/players');
  const { id } = useParams<{ id: string }>();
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
    setFormData,
  } = usePlayerForm();
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (isRedirecting) return;
    async function fetchPlayer() {
      const res = await apiFetch(`/api/players/${id}`);
      if (!res.ok) {
        setNotFound(true);
        setLoading(false);
        return;
      }

      const player = await res.json();
      setFormData({
        name: player.name,
        nameKana: player.name_kana ?? '',
        rank: player.rank as Rank,
        gradeOptionId: player.grade_option_id ?? '',
        isGuest: player.is_guest,
        isActive: player.is_active ?? true,
        guestOrgName: player.guest_org_name ?? '',
      });
      setLoading(false);
    }
    fetchPlayer();
  }, [isRedirecting, id, setFormData]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // 連打で PATCH が複数回飛ばないよう、送信中は以降の送信を無視する
    if (!beginSubmit()) return;

    if (!validate()) {
      endSubmit();
      return;
    }

    try {
      const res = await apiFetch(`/api/players/${id}`, {
        method: 'PATCH',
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
        failSubmit(await readApiErrorMessage(res, PLAYER_MESSAGES.updateFailed));
        return;
      }

      // 成功時は endSubmit しない（遷移が完了するまでボタンを無効のままにする）
      router.push(orgPath(orgId, '/players'));
    } catch (error) {
      console.error('Failed to update player:', error);
      failSubmit(AUTH_MESSAGES.networkError);
    }
  }

  if (isRedirecting) return null;

  if (loading) {
    return (
      <div className="mx-auto max-w-lg px-4 py-8">
        <p className="text-center text-gray-500">読み込み中...</p>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-lg px-4 py-8">
        <p className="text-center text-red-600">選手が見つかりません</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold">選手編集</h1>
      <PlayerForm
        formData={formData}
        errors={errors}
        gradeOptions={gradeOptions}
        submitting={submitting}
        submitError={submitError}
        submitLabel="更新"
        onSubmit={handleSubmit}
        onCancel={() => router.push(orgPath(orgId, '/players'))}
        onFieldChange={updateField}
      />
    </div>
  );
}

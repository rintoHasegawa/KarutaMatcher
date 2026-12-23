'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { orgPath } from '@/constants/org';
import type { Rank } from '@/constants/rank';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { useOrgId } from '@/contexts/org-context';
import { PlayerForm } from '@/features/player-management/components/PlayerForm';
import { useGradeOptions } from '@/features/player-management/hooks/use-grade-options';
import { usePlayerForm } from '@/features/player-management/hooks/use-player-form';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';
import { normalizeLegacyNameKana } from '@/utils/kana';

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
    // 取得をやり直したとき、古い応答で新しい結果を上書きしないよう破棄済みの応答は無視する
    let ignore = false;
    async function fetchPlayer() {
      setLoading(true);
      setNotFound(false);
      try {
        const res = await apiFetch(`/api/players/${id}`);
        if (ignore) return;
        if (!res.ok) {
          setNotFound(true);
          return;
        }

        const player = await res.json();
        if (ignore) return;
        setFormData({
          name: player.name,
          // 読みがカタカナだった頃のデータも，ひらがなの読み欄でそのまま保存できるよう変換しておく
          nameKana: normalizeLegacyNameKana(player.name_kana ?? ''),
          rank: player.rank as Rank,
          gradeOptionId: player.grade_option_id ?? '',
          isGuest: player.is_guest,
          isActive: player.is_active ?? true,
          guestOrgName: player.guest_org_name ?? '',
        });
      } catch (error) {
        if (ignore) return;
        console.error('Failed to fetch player:', error);
        setNotFound(true);
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    fetchPlayer();
    return () => {
      ignore = true;
    };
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
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-center text-gray-500">読み込み中...</p>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-center text-red-600">選手が見つかりません</p>
      </div>
    );
  }

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      {/* 入力欄が横に伸びすぎないよう狭い幅に止め、見出しごと画面の中央に置く */}
      <div className="mx-auto max-w-lg">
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
    </div>
  );
}

'use client';

import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { AUTH_MESSAGES, EDIT_CONFLICT_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { orgPath } from '@/constants/org';
import type { RealtimeTable } from '@/constants/realtime';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { useOrgId } from '@/contexts/org-context';
import { PlayerForm } from '@/features/player-management/components/PlayerForm';
import { useGradeOptions } from '@/features/player-management/hooks/use-grade-options';
import { usePlayerForm } from '@/features/player-management/hooks/use-player-form';
import {
  toPlayerFormValues,
  useSharedPlayerForm,
} from '@/features/player-management/hooks/use-shared-player-form';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

/** 編集画面に出している内容のテーブル（区分の選択肢は useGradeOptions が取り直す） */
const PLAYER_EDIT_TABLES: readonly RealtimeTable[] = ['players'];

export default function EditPlayerPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/players');
  const { id } = useParams<{ id: string }>();
  const { gradeOptions } = useGradeOptions();
  // viewer は一覧へ戻すので，共有にも加わらない
  const shared = useSharedPlayerForm(isRedirecting ? null : orgPath(orgId, `/players/${id}/edit`));
  const { store } = shared;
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
  } = usePlayerForm(undefined, shared);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  /** 最後に始めた取得の番号（遅れて届いた古い応答で，新しい表示を上書きしないため） */
  const latestFetchRef = useRef(0);

  /** @param silent - 読み込み中の表示に切り替えず，通信の失敗では今の表示を残す（ほかの人の保存を反映するとき） */
  const fetchPlayer = useCallback(
    async (silent = false) => {
      const fetchId = ++latestFetchRef.current;
      const isStale = () => fetchId !== latestFetchRef.current;
      // まだ 1 度も表示できていなければ残す表示が無いため，静かな取り直しでも失敗を出す
      const keepsShown = () => silent && store.getSnapshot().saved.size > 0;
      try {
        const res = await apiFetch(`/api/players/${id}`);
        if (isStale()) return;
        if (!res.ok) {
          // 開いている間に削除されたときも「見つかりません」にする
          if (!keepsShown() || res.status === 404) setNotFound(true);
          return;
        }
        const player = await res.json();
        if (isStale()) return;
        store.setSaved(toPlayerFormValues(player));
      } catch (error) {
        if (isStale()) return;
        console.error('Failed to fetch player:', error);
        if (!keepsShown()) setNotFound(true);
      } finally {
        // 静かな取り直しに追い越されたときも，読み込み中のまま残さない
        if (!isStale()) setLoading(false);
      }
    },
    [id, store],
  );

  useEffect(() => {
    if (isRedirecting) return;
    void Promise.resolve().then(() => {
      setLoading(true);
      setNotFound(false);
      return fetchPlayer();
    });
    return () => {
      latestFetchRef.current += 1;
    };
  }, [isRedirecting, fetchPlayer]);

  useRealtimeRefresh(PLAYER_EDIT_TABLES, () => {
    if (!isRedirecting) void fetchPlayer(true);
  });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // 連打で PATCH が複数回飛ばないよう、送信中は以降の送信を無視する
    if (!beginSubmit()) return;

    if (!validate()) {
      endSubmit();
      return;
    }

    try {
      const submitted = store.collectDirty();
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
          // 編集を始めたときの値．ここから変えた欄だけが保存され，ほかの人の保存とぶつかれば止まる
          expected: shared.expectedValues(),
        }),
      });

      if (res.status === 409) {
        const { conflicts } = (await res.json()) as { conflicts?: Record<string, string | boolean | null> };
        // 入力は残し，欄のそばに保存済みの内容を出す（もう一度押すと今の入力で保存する）
        shared.markConflicts(conflicts ?? {}, submitted, formData.isGuest);
        await fetchPlayer(true);
        failSubmit(
          Object.keys(conflicts ?? {}).length > 0 ? EDIT_CONFLICT_MESSAGES.notSaved : EDIT_CONFLICT_MESSAGES.changedByOthers,
        );
        return;
      }
      if (!res.ok) {
        failSubmit(await readApiErrorMessage(res, PLAYER_MESSAGES.updateFailed));
        return;
      }

      store.markSaved(submitted);
      // 成功時は endSubmit しない（遷移が完了するまでボタンを無効のままにする）
      router.push(orgPath(orgId, '/players'));
    } catch (error) {
      console.error('Failed to update player:', error);
      failSubmit(AUTH_MESSAGES.networkError);
    }
  }

  function handleCancel() {
    // 同じ画面を開いているほかの人の画面からも，自分の入力途中の内容を消す
    shared.discard();
    router.push(orgPath(orgId, '/players'));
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
        <p className="text-center text-red-700">選手が見つかりません</p>
      </div>
    );
  }

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      {/* 入力欄が横に伸びすぎないよう狭い幅に止め、見出しごと画面の中央に置く */}
      <div className="mx-auto max-w-lg">
        <h1 className="mb-6 text-2xl font-bold">選手編集</h1>
        {shared.overwrittenNotice && (
          <p role="alert" className="mb-4 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {shared.overwrittenNotice}
          </p>
        )}
        <PlayerForm
          formData={formData}
          errors={errors}
          gradeOptions={gradeOptions}
          submitting={submitting}
          submitError={submitError}
          submitLabel="更新"
          onSubmit={handleSubmit}
          onCancel={handleCancel}
          onFieldChange={updateField}
          sharing={shared.sharing}
        />
      </div>
    </div>
  );
}

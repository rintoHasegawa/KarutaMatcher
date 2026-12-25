'use client';

import { useCallback, useRef, useState } from 'react';

import { apiFetch } from '@/lib/api/client';
import { EDIT_CONFLICT_MESSAGES, GRADE_OPTION_MESSAGES } from '@/constants/messages';
import { FORM_SHARE_TEXT_MAX_LENGTH, type RealtimeTable } from '@/constants/realtime';
import { useAsyncResource } from '@/hooks/use-async-resource';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { useSharedForm, type CompositionHandlers } from '@/hooks/use-shared-form';
import type { SharedFormStoreOptions } from '@/utils/shared-form-store';

type GradeOption = {
  id: string;
  template_id: string;
  label: string;
  sort_order: number;
};

async function fetchGradeOptions(): Promise<GradeOption[]> {
  const res = await apiFetch('/api/grade-options');
  if (!res.ok) throw new Error('failed to fetch grade options');
  return res.json();
}

/** 区分の一覧に関わるテーブル（テンプレートの切り替えは organizations の変更で届く） */
const GRADE_TABLES: readonly RealtimeTable[] = ['grade_options', 'grade_templates', 'organizations'];

const LABEL_KEY_PREFIX = 'grade:';
const labelKey = (id: string) => `${LABEL_KEY_PREFIX}${id}`;

const SHARED_FORM_OPTIONS: SharedFormStoreOptions = {
  parseValue: (key, value) =>
    key.startsWith(LABEL_KEY_PREFIX) && typeof value === 'string' && value.length <= FORM_SHARE_TEXT_MAX_LENGTH
      ? value
      : undefined,
};

/** 区分の名前の，入力途中の内容（同じ画面を開いている人と共有する） */
export type GradeLabelDrafts = {
  /** 入力途中の名前（入力していなければ保存済みの名前） */
  valueOf: (id: string) => string | undefined;
  setValue: (id: string, label: string) => void;
  /** 自分の入力途中の名前を捨てる（ほかの人が入力中のものは残す） */
  discard: (id: string) => void;
  /** 「○○さんが入力中」（いなければ null） */
  typingLabel: (id: string) => string | null;
  /** 保存がぶつかったときの知らせ（ぶつかっていなければ null） */
  conflictMessage: (id: string) => string | null;
  /** 日本語入力の変換中に，ほかの人の入力で変換が壊れないようにするためのハンドラー */
  compositionHandlers: (id: string) => CompositionHandlers;
};

type UseGradeOptionsManagerParams = {
  /** 入力途中の名前を共有する画面のパス（在席情報のパスと同じ形．省略すると共有しない） */
  sharePath?: string;
  /** 見るだけの利用者（viewer）は true（入力途中の名前を見られるが，送らない） */
  readOnly?: boolean;
};

/** 区分選択肢の CRUD・並べ替えを管理するフック */
export function useGradeOptionsManager({ sharePath, readOnly }: UseGradeOptionsManagerParams = {}) {
  const form = useSharedForm({ path: sharePath ?? null, readOnly, options: SHARED_FORM_OPTIONS });
  const { store, snapshot } = form;
  /** 編集していた区分をほかの人が削除したことの知らせ */
  const [notice, setNotice] = useState<string | null>(null);

  const fetchOptions = useCallback(async () => {
    const fetched = await fetchGradeOptions();
    const lostMine = store.setSaved(new Map(fetched.map((o) => [labelKey(o.id), o.label])));
    if (lostMine) setNotice(EDIT_CONFLICT_MESSAGES.gradeDeleted);
    return fetched;
  }, [store]);

  const {
    data: options,
    setData: setOptions,
    loading,
    error,
    setError,
    refetch,
    refresh,
  } = useAsyncResource<GradeOption[]>(fetchOptions, [], GRADE_OPTION_MESSAGES.fetchFailed);

  useRealtimeRefresh(GRADE_TABLES, () => {
    void refresh();
  });

  const addOption = useCallback(
    async (label: string) => {
      setError(null);
      try {
        const res = await apiFetch('/api/grade-options', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ label }),
        });

        if (!res.ok) {
          const body = await res.json();
          setError(body.error ?? GRADE_OPTION_MESSAGES.addFailed);
          return false;
        }
      } catch {
        // 通信エラー・応答が JSON でない
        setError(GRADE_OPTION_MESSAGES.addFailed);
        return false;
      }

      await refetch();
      return true;
    },
    [refetch, setError],
  );

  const updateOption = useCallback(
    async (id: string, label: string) => {
      setError(null);
      setNotice(null);
      const key = labelKey(id);
      const submitted = store.collectDirty().filter((entry) => entry.key === key);
      try {
        const res = await apiFetch(`/api/grade-options/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ label, expectedLabel: store.expectedValue(key) }),
        });

        if (res.status === 409) {
          const { current } = (await res.json()) as { current: string };
          store.markConflicts(new Map([[key, current]]));
          await refresh();
          return false;
        }

        if (!res.ok) {
          const body = await res.json();
          setError(body.error ?? GRADE_OPTION_MESSAGES.updateFailed);
          return false;
        }
      } catch {
        // 通信エラー・応答が JSON でない．入力は残っているので，もう一度保存できる
        setError(GRADE_OPTION_MESSAGES.updateFailed);
        return false;
      }

      store.markSaved(submitted);
      await refetch();
      return true;
    },
    [store, refetch, refresh, setError],
  );

  const deleteOption = useCallback(
    async (id: string) => {
      setError(null);
      setNotice(null);
      try {
        const res = await apiFetch(`/api/grade-options/${id}`, { method: 'DELETE' });

        if (!res.ok) {
          const body = await res.json();
          setError(body.error ?? GRADE_OPTION_MESSAGES.deleteFailed);
          return false;
        }
      } catch {
        // 通信エラー・応答が JSON でない
        setError(GRADE_OPTION_MESSAGES.deleteFailed);
        return false;
      }

      await refetch();
      return true;
    },
    [refetch, setError],
  );

  /** 画面に出している仮の並び（shown）と，失敗したときに戻す保存済みの並び（saved） */
  const orderRef = useRef<{ shown: GradeOption[]; saved: GradeOption[] } | null>(null);

  const reorderOptions = useCallback(
    async (orderedIds: string[]) => {
      setError(null);

      // 前の並べ替えの応答を待つ間に続けて並べ替えたときは，前の仮の並びではなく保存済みの並びを引き継ぐ
      const order = orderRef.current?.shown === options ? orderRef.current : { shown: options, saved: options };

      // 楽観的更新
      const map = new Map(options.map((o) => [o.id, o]));
      const reordered = orderedIds
        .map((id, i) => {
          const opt = map.get(id);
          return opt ? { ...opt, sort_order: i + 1 } : null;
        })
        .filter((o): o is GradeOption => o !== null);
      order.shown = reordered;
      orderRef.current = order;
      setOptions(reordered);

      // 再 GET ではなくローカルでロールバックする（エラー表示を消さないため）．
      // 待っている間に新しい一覧が届いていたら，古い並びで上書きしない
      const rollback = () => setOptions((current) => (current === reordered ? order.saved : current));

      try {
        const res = await apiFetch('/api/grade-options/reorder', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderedIds }),
        });

        if (!res.ok) {
          const body = await res.json();
          rollback();
          setError(body.error ?? GRADE_OPTION_MESSAGES.reorderFailed);
          return false;
        }
      } catch {
        // 通信エラー・応答が JSON でない
        rollback();
        setError(GRADE_OPTION_MESSAGES.reorderFailed);
        return false;
      }

      order.saved = reordered;
      return true;
    },
    [options, setOptions, setError],
  );

  const labelDrafts: GradeLabelDrafts = {
    valueOf: (id) => form.valueOf(labelKey(id)) as string | undefined,
    setValue: (id, label) => form.setValue(labelKey(id), label),
    discard: (id) => form.discard((key) => key === labelKey(id)),
    typingLabel: (id) => form.typingLabel(labelKey(id)),
    conflictMessage: (id) => {
      const current = snapshot.conflicts.get(labelKey(id));
      return typeof current === 'string' ? EDIT_CONFLICT_MESSAGES.gradeLabel(current) : null;
    },
    compositionHandlers: (id) => form.compositionHandlers(labelKey(id)),
  };

  return {
    options,
    labelDrafts,
    notice: notice ?? form.overwrittenNotice,
    loading,
    error,
    addOption,
    updateOption,
    deleteOption,
    reorderOptions,
    refetch,
  };
}

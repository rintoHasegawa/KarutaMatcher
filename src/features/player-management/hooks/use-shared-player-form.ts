'use client';

import { useCallback, useMemo, useState } from 'react';

import { FORM_SHARE_TEXT_MAX_LENGTH } from '@/constants/realtime';
import { useSharedForm, type CompositionHandlers } from '@/hooks/use-shared-form';
import { isRank } from '@/lib/api/player-validation';
import type { Player } from '@/types/tables';
import { normalizeLegacyNameKana } from '@/utils/kana';
import {
  isDirtyEntry,
  type SharedFormStoreOptions,
  type SubmittedEntry,
} from '@/utils/shared-form-store';

import type { PlayerFormData } from './use-player-form';

/** 入力途中の内容を共有しているときの，欄ごとの状態 */
export type PlayerFormSharing = {
  /** 「○○さんが入力中」（いなければ null） */
  typingLabel: (field: keyof PlayerFormData) => string | null;
  /** 保存がぶつかった欄の，今の保存済みの値（ぶつかっていなければ undefined） */
  conflictValue: (field: keyof PlayerFormData) => unknown;
  /** 日本語入力の変換中に，ほかの人の入力で変換が壊れないようにするためのハンドラー */
  compositionHandlers: (field: keyof PlayerFormData) => CompositionHandlers;
  /** 会名を入力している間に，ほかの人がゲスト選手から外したか（会名の欄を隠すと入力が消えて見えるため） */
  isGuestRemovedByOthers: boolean;
};

/** ほかの画面から届いた値の形を確かめる（形が違えば undefined） */
function parsePlayerField(key: string, value: unknown): unknown {
  switch (key) {
    case 'name':
    case 'nameKana':
    case 'gradeOptionId':
    case 'guestOrgName':
      return typeof value === 'string' && value.length <= FORM_SHARE_TEXT_MAX_LENGTH
        ? value
        : undefined;
    case 'rank':
      return isRank(value) ? value : undefined;
    case 'isGuest':
    case 'isActive':
      return typeof value === 'boolean' ? value : undefined;
    default:
      return undefined;
  }
}

const SHARED_FORM_OPTIONS: SharedFormStoreOptions = { parseValue: parsePlayerField };

const FIELDS: readonly (keyof PlayerFormData)[] = [
  'name',
  'nameKana',
  'rank',
  'gradeOptionId',
  'isGuest',
  'isActive',
  'guestOrgName',
];

/** 取得した選手を，フォームの欄ごとの保存済みの値にする */
export function toPlayerFormValues(
  player: Pick<
    Player,
    'name' | 'name_kana' | 'rank' | 'grade_option_id' | 'is_guest' | 'is_active' | 'guest_org_name'
  >,
): ReadonlyMap<string, unknown> {
  return new Map<keyof PlayerFormData, unknown>([
    ['name', player.name],
    // 読みがカタカナだった頃のデータも，ひらがなの読み欄でそのまま保存できるよう変換しておく
    ['nameKana', normalizeLegacyNameKana(player.name_kana ?? '')],
    ['rank', player.rank],
    ['gradeOptionId', player.grade_option_id ?? ''],
    ['isGuest', player.is_guest],
    ['isActive', player.is_active ?? true],
    ['guestOrgName', player.guest_org_name ?? ''],
  ]);
}

/**
 * 選手の編集画面の入力内容（同じ選手の編集画面を開いている人と，入力途中の内容を共有する）
 * @param path - 画面のパス（在席情報のパスと同じ形．null なら共有しない）
 */
export function useSharedPlayerForm(path: string | null) {
  const {
    store,
    snapshot,
    valueOf,
    setValue,
    typingLabel,
    compositionHandlers,
    discard,
    overwrittenNotice,
  } = useSharedForm({
    path,
    options: SHARED_FORM_OPTIONS,
  });

  const formData = useMemo(
    () =>
      Object.fromEntries(
        FIELDS.map((field) => [field, valueOf(field)]).filter(([, value]) => value !== undefined),
      ) as Partial<PlayerFormData>,
    [valueOf],
  );

  /** 保存の API に「編集を始めたときの値」として渡す，欄ごとの値 */
  const expectedValues = useCallback(
    () => Object.fromEntries(FIELDS.map((field) => [field, store.expectedValue(field)])),
    [store],
  );

  /**
   * 保存を止めた衝突を記録する
   * @param conflicts - ぶつかった欄 → 今の保存済みの値（空は null）
   * @param submitted - 保存に出した，変えた欄
   * @param submittedIsGuest - 保存に出した「ゲスト選手」の値
   */
  const markConflicts = useCallback(
    (
      conflicts: Record<string, string | boolean | null>,
      submitted: readonly SubmittedEntry[],
      submittedIsGuest: boolean,
    ) => {
      const current = new Map(
        Object.entries(conflicts).map(([field, value]) => [field, value ?? '']),
      );
      const isEdited = (field: string) => submitted.some(({ key }) => key === field);
      // 会名だけを変えている間に，ほかの人がゲストから外していた．会名はゲストのときしか保存できないため，
      // 「ゲスト選手」も自分の入力として残す（もう一度保存を押すと，会名ごと自分の入力で保存される）
      const keepsGuest =
        submittedIsGuest && current.get('isGuest') === false && !isEdited('isGuest');
      if (keepsGuest) store.keepValue('isGuest', true, false);
      // ゲストを外す保存では会名も消すため，会名を変えていなくても会名がぶつかる
      const related = submittedIsGuest || isEdited('guestOrgName') ? [] : ['guestOrgName'];
      store.markConflicts(
        current,
        related.filter((field) => current.has(field)),
      );
    },
    [store],
  );

  const orgNameEntry = snapshot.entries.get('guestOrgName');
  const isEditingOrgName = orgNameEntry !== undefined && isDirtyEntry(orgNameEntry);

  // 会名を入力している間に，保存済みの「ゲスト選手」が外れたか．元の会名が空だと，自分でゲストを付けて
  // 会名を入れてから外しただけのときと今の値だけでは区別できないため，外れたことを覚えておく
  const savedIsGuest = snapshot.saved.get('isGuest');
  const [seenIsGuest, setSeenIsGuest] = useState(savedIsGuest);
  const [wasGuestRemoved, setWasGuestRemoved] = useState(false);
  if (savedIsGuest !== seenIsGuest) {
    setSeenIsGuest(savedIsGuest);
    setWasGuestRemoved(seenIsGuest === true && savedIsGuest === false && isEditingOrgName);
  } else if (wasGuestRemoved && !isEditingOrgName) {
    setWasGuestRemoved(false);
  }

  const sharing: PlayerFormSharing = {
    typingLabel,
    conflictValue: (field) => {
      // ゲストを外すのをやめたら，会名は保存済みの値のままなのでぶつからない
      if (field === 'guestOrgName' && !orgNameEntry && formData.isGuest) return undefined;
      return snapshot.conflicts.get(field);
    },
    compositionHandlers,
    // 自分でゲストを付けて外しただけのとき（元の会名が空）と，ゲストを外す入力の途中は含めない
    isGuestRemovedByOthers:
      formData.isGuest === false &&
      !snapshot.entries.has('isGuest') &&
      isEditingOrgName &&
      (wasGuestRemoved || orgNameEntry.base !== ''),
  };

  return {
    store,
    formData,
    setField: setValue,
    expectedValues,
    markConflicts,
    discard,
    sharing,
    overwrittenNotice,
  };
}

'use client';

import { useState } from 'react';

import type { Rank } from '@/constants/rank';
import { RANKS } from '@/constants/rank';
import { useSubmitGuard } from '@/hooks/use-submit-guard';

export type PlayerFormData = {
  name: string;
  nameKana: string;
  rank: Rank;
  gradeOptionId: string;
  isGuest: boolean;
  isActive: boolean;
  guestOrgName: string;
};

export type PlayerFormErrors = Partial<Record<keyof PlayerFormData, string>>;

const INITIAL_FORM_DATA: PlayerFormData = {
  name: '',
  nameKana: '',
  rank: 'C',
  gradeOptionId: '',
  isGuest: false,
  isActive: true,
  guestOrgName: '',
};

/** 選手登録・編集フォームの状態管理とバリデーションを行うフック */
export function usePlayerForm(initialData?: Partial<PlayerFormData>) {
  const [formData, setFormData] = useState<PlayerFormData>({
    ...INITIAL_FORM_DATA,
    ...initialData,
  });
  const [errors, setErrors] = useState<PlayerFormErrors>({});
  const { submitting, beginSubmit, endSubmit } = useSubmitGuard();

  function updateField<K extends keyof PlayerFormData>(key: K, value: PlayerFormData[K]) {
    setFormData((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function validate(): boolean {
    const newErrors: PlayerFormErrors = {};

    if (!formData.name.trim()) {
      newErrors.name = '名前を入力してください';
    }

    if (!formData.nameKana.trim()) {
      newErrors.nameKana = 'ナマエ（カナ）を入力してください';
    }

    if (!RANKS.includes(formData.rank)) {
      newErrors.rank = '級を選択してください';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }

  return {
    formData,
    errors,
    submitting,
    beginSubmit,
    endSubmit,
    updateField,
    validate,
    setFormData,
  };
}

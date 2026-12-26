'use client';

import { useState } from 'react';

import type { Rank } from '@/constants/rank';
import { DEFAULT_RANK, RANKS } from '@/constants/rank';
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
  rank: DEFAULT_RANK,
  gradeOptionId: '',
  isGuest: false,
  isActive: true,
  guestOrgName: '',
};

/** フックの外で持つ入力内容（編集画面では，入力途中の内容をほかの人と共有するため） */
export type ExternalPlayerForm = {
  formData: Partial<PlayerFormData>;
  setField: <K extends keyof PlayerFormData>(key: K, value: PlayerFormData[K]) => void;
};

/**
 * 選手登録・編集フォームの状態管理とバリデーションを行うフック
 * @param initialData - 最初の入力内容（external を渡すときは使わない）
 * @param external - 入力内容をフックの外で持つとき，その読み書き
 */
export function usePlayerForm(initialData?: Partial<PlayerFormData>, external?: ExternalPlayerForm) {
  const [localFormData, setFormData] = useState<PlayerFormData>({
    ...INITIAL_FORM_DATA,
    ...initialData,
  });
  const formData = external ? { ...INITIAL_FORM_DATA, ...external.formData } : localFormData;
  const [errors, setErrors] = useState<PlayerFormErrors>({});
  const guard = useSubmitGuard();
  const { submitting, endSubmit } = guard;
  // API 送信の失敗（400 / 500・通信エラー）を画面に表示するためのメッセージ
  const [submitError, setSubmitError] = useState<string | null>(null);

  /**
   * 送信を開始する（二重送信ガード．開始時に前回の送信失敗メッセージを消す）
   * @returns 送信を開始できたら true。既に送信中なら false（呼び出し側は送信せず中断する）
   */
  function beginSubmit(): boolean {
    if (!guard.beginSubmit()) return false;
    setSubmitError(null);
    return true;
  }

  /**
   * 送信失敗を記録し、再送信できる状態に戻す
   * @param message - 画面に表示するエラーメッセージ
   */
  function failSubmit(message: string): void {
    setSubmitError(message);
    endSubmit();
  }

  function updateField<K extends keyof PlayerFormData>(key: K, value: PlayerFormData[K]) {
    if (external) external.setField(key, value);
    else setFormData((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function validate(): boolean {
    const newErrors: PlayerFormErrors = {};

    if (!formData.name.trim()) {
      newErrors.name = '名前を入力してください';
    }

    if (!formData.nameKana.trim()) {
      newErrors.nameKana = 'よみを入力してください';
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
    submitError,
    beginSubmit,
    endSubmit,
    failSubmit,
    updateField,
    validate,
    setFormData,
  };
}

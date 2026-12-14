'use client';

import { useRef, useState } from 'react';

import type { Rank } from '@/constants/rank';
import { RANKS } from '@/constants/rank';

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
  const [submitting, setSubmitting] = useState(false);
  // API 送信の失敗（400 / 500・通信エラー）を画面に表示するためのメッセージ
  const [submitError, setSubmitError] = useState<string | null>(null);
  // submitting（state）は再レンダリングまでボタンの disabled に反映されないため、
  // 同一ティック〜次レンダリングまでの連打を弾く同期フラグを別に持つ
  const submittingRef = useRef(false);

  /**
   * 送信を開始する（二重送信ガード）
   * @returns 送信を開始できたら true。既に送信中なら false（呼び出し側は送信せず中断する）
   */
  function beginSubmit(): boolean {
    if (submittingRef.current) return false;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    return true;
  }

  /**
   * 送信状態を解除して再送信できる状態に戻す
   * 成功して画面遷移する場合は呼ばない（遷移完了までボタンを無効のままにして連打を防ぐ）
   */
  function endSubmit(): void {
    submittingRef.current = false;
    setSubmitting(false);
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
    submitError,
    beginSubmit,
    endSubmit,
    failSubmit,
    updateField,
    validate,
    setFormData,
  };
}

'use client';

import { useCallback, useRef, useState } from 'react';

type UseSubmitGuardReturn = {
  /** 送信中か（ボタンの disabled・「保存中...」表示に使う） */
  submitting: boolean;
  /**
   * 送信を開始する（二重送信ガード）
   * @returns 送信を開始できたら true。既に送信中なら false（呼び出し側は送信せず中断する）
   */
  beginSubmit: () => boolean;
  /**
   * 送信状態を解除して再送信できる状態に戻す
   * 成功して画面遷移する場合は呼ばない（遷移完了までボタンを無効のままにして連打を防ぐ）
   */
  endSubmit: () => void;
};

/** フォーム送信の二重送信を防ぐフック */
export function useSubmitGuard(): UseSubmitGuardReturn {
  const [submitting, setSubmitting] = useState(false);
  // submitting（state）は再レンダリングまでボタンの disabled に反映されないため、
  // 同一ティック〜次レンダリングまでの連打を弾く同期フラグを別に持つ
  const submittingRef = useRef(false);

  const beginSubmit = useCallback((): boolean => {
    if (submittingRef.current) return false;
    submittingRef.current = true;
    setSubmitting(true);
    return true;
  }, []);

  const endSubmit = useCallback((): void => {
    submittingRef.current = false;
    setSubmitting(false);
  }, []);

  return { submitting, beginSubmit, endSubmit };
}

'use client';

import { useCallback, useRef, useState } from 'react';

import { AUTH_MESSAGES } from '@/constants/messages';
import { AUDIT_MESSAGES } from '@/constants/audit';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';

import type { RestorePreview, RestoreTarget } from '../utils/types';

const HTTP_CONFLICT = 409;

/**
 * 復元の確認画面（プレビュー）と実行を扱うフック。
 * 実行はプレビュー時の maxSeq を添えて送り，その後に変更があった場合（409）はプレビューを取り直す。
 */
export function useRestore(onRestored: () => void) {
  const [target, setTarget] = useState<RestoreTarget | null>(null);
  const [force, setForceState] = useState(false);
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // force を素早く切り替えると前のプレビューの応答が後から届くことがある．それを反映すると
  // 今の force と食い違うプレビュー（maxSeq）で実行してしまうため，最後に始めた取得だけを反映する
  const previewRequestIdRef = useRef(0);

  const loadPreview = useCallback(async (next: RestoreTarget, nextForce: boolean) => {
    const requestId = ++previewRequestIdRef.current;
    const isCurrent = () => previewRequestIdRef.current === requestId;
    setLoading(true);
    setPreview(null);
    try {
      const res = await apiFetch('/api/audit-logs/restore/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...next, force: nextForce }),
      });
      if (!res.ok) {
        const message = await readApiErrorMessage(res, AUDIT_MESSAGES.previewFailed);
        if (isCurrent()) setError(message);
        return;
      }
      const data: RestorePreview = await res.json();
      if (isCurrent()) setPreview(data);
    } catch (err) {
      console.error('Failed to preview restore:', err);
      if (isCurrent()) setError(AUTH_MESSAGES.networkError);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, []);

  /** 確認画面を開く */
  const open = useCallback(
    (next: RestoreTarget) => {
      setTarget(next);
      setForceState(false);
      setError(null);
      setMessage(null);
      void loadPreview(next, false);
    },
    [loadPreview],
  );

  const close = useCallback(() => {
    // 閉じた後に取得中のプレビューが届いても反映しない（取得中に閉じても読み込み中を残さない）
    previewRequestIdRef.current += 1;
    setLoading(false);
    setTarget(null);
    setPreview(null);
    setError(null);
  }, []);

  /** 競合した行も上書きして戻すかを切り替える（戻せるかの判定が変わるためプレビューを取り直す） */
  const setForce = useCallback(
    (value: boolean) => {
      setForceState(value);
      setError(null);
      if (target) void loadPreview(target, value);
    },
    [target, loadPreview],
  );

  const execute = useCallback(async () => {
    if (!target || !preview) return;
    setExecuting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/audit-logs/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...target, force, expectedMaxSeq: preview.maxSeq }),
      });
      if (!res.ok) {
        setError(await readApiErrorMessage(res, AUDIT_MESSAGES.restoreFailed));
        // 確認画面の内容が古い・戻せない行があった場合は，最新の状態で確認し直してもらう
        if (res.status === HTTP_CONFLICT) void loadPreview(target, force);
        return;
      }
      const { appliedCount } = (await res.json()) as { appliedCount: number };
      setMessage(appliedCount > 0 ? AUDIT_MESSAGES.restored : AUDIT_MESSAGES.nothingToRestore);
      setTarget(null);
      setPreview(null);
      onRestored();
    } catch (err) {
      console.error('Failed to restore:', err);
      setError(AUTH_MESSAGES.networkError);
    } finally {
      setExecuting(false);
    }
  }, [target, preview, force, loadPreview, onRestored]);

  return { target, preview, force, setForce, loading, executing, error, message, open, close, execute };
}

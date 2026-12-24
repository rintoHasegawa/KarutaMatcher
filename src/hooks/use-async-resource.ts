'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * 非同期リソースの取得・ローディング・エラー状態を共通化するフック
 *
 * - マウント時に `fetcher` を実行してデータを取得する
 * - 取得の loading / error を内部で管理する
 * - 変更系（mutation）は呼び出し側で実装し、`setData`（楽観的更新・ロールバック）/
 *   `setError`（失敗メッセージ）/ `refetch`（成功後の再取得）を組み合わせる
 * - `refresh` は loading を立てずに取り直す（他の人の変更を反映するとき．表示を「読み込み中」に切り替えない）
 *
 * @param fetcher 成功時はデータを返し、失敗時は throw する取得関数（参照安定であること = useCallback 推奨）
 * @param initialData 取得前の初期値
 * @param fetchErrorMessage 取得失敗時に設定するエラーメッセージ
 */
export function useAsyncResource<T>(
  fetcher: () => Promise<T>,
  initialData: T,
  fetchErrorMessage: string,
) {
  const [data, setData] = useState<T>(initialData);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetcher());
    } catch {
      setError(fetchErrorMessage);
    } finally {
      setLoading(false);
    }
  }, [fetcher, fetchErrorMessage]);

  const refresh = useCallback(async () => {
    try {
      setData(await fetcher());
      // 消すのは取得の失敗だけにする（保存の失敗の表示が，ほかの人の変更を反映しただけで消えないように）
      setError((prev) => (prev === fetchErrorMessage ? null : prev));
    } catch {
      setError(fetchErrorMessage);
    }
  }, [fetcher, fetchErrorMessage]);

  // マウント時の初回取得。effect 内で同期的に setState しないようマイクロタスクへ逃がす
  useEffect(() => {
    void Promise.resolve().then(refetch);
  }, [refetch]);

  return { data, setData, loading, error, setError, refetch, refresh };
}

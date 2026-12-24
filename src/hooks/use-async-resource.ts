'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 非同期リソースの取得・ローディング・エラー状態を共通化するフック
 *
 * - マウント時に `fetcher` を実行してデータを取得する
 * - 取得の loading / error を内部で管理する
 * - 変更系（mutation）は呼び出し側で実装し、`setData`（楽観的更新・ロールバック）/
 *   `setError`（失敗メッセージ）/ `refetch`（成功後の再取得）を組み合わせる
 * - `refresh` は loading を立てずに取り直す（他の人の変更を反映するとき．表示を「読み込み中」に切り替えない）
 * - 応答が逆順に届いたら，後から始めた取得の結果を残す
 * - `discardPending` は取得中の応答を捨てる（楽観的更新を，更新前に始めた取得の古い値で上書きしないため）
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

  /** 取得の番号と，結果を反映した最後の番号・成否が決まった最後の番号（応答が逆順に届いても古い結果で上書きしないため） */
  const lastRequestRef = useRef(0);
  const lastAppliedRef = useRef(0);
  const lastSettledRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++lastRequestRef.current;
    try {
      const next = await fetcher();
      if (request < lastAppliedRef.current) return;
      lastAppliedRef.current = request;
      setData(next);
      // 後から始めた取得が失敗していれば，その表示は残す（出しているデータが最新とは限らないため）
      if (request < lastSettledRef.current) return;
      lastSettledRef.current = request;
      // 消すのは取得の失敗だけにする（保存の失敗の表示が，ほかの人の変更を反映しただけで消えないように）
      setError((prev) => (prev === fetchErrorMessage ? null : prev));
    } catch {
      if (request < lastSettledRef.current) return;
      lastSettledRef.current = request;
      setError(fetchErrorMessage);
    }
  }, [fetcher, fetchErrorMessage]);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    await load();
    setLoading(false);
  }, [load]);

  const refresh = load;

  const discardPending = useCallback(() => {
    const request = ++lastRequestRef.current;
    lastAppliedRef.current = request;
    lastSettledRef.current = request;
  }, []);

  // マウント時の初回取得。effect 内で同期的に setState しないようマイクロタスクへ逃がす
  useEffect(() => {
    void Promise.resolve().then(refetch);
  }, [refetch]);

  return { data, setData, loading, error, setError, refetch, refresh, discardPending };
}

'use client';

import { useSyncExternalStore } from 'react';

import { LOCAL_TODAY_REFRESH_INTERVAL_MS } from '@/constants/date';
import { localToday } from '@/utils/local-date';

/**
 * 日付の変わり目を拾うきっかけ（一定間隔・画面に戻ったとき）を React に知らせる
 * 日付そのものは getSnapshot で毎回取り直すので，ここでは変化の有無を判定しない
 */
function subscribe(onChange: () => void): () => void {
  const intervalId = window.setInterval(onChange, LOCAL_TODAY_REFRESH_INTERVAL_MS);
  // スリープ・タブの切り替え中は interval が止まる・間引かれるため，戻った時点で取り直す
  document.addEventListener('visibilitychange', onChange);
  return () => {
    window.clearInterval(intervalId);
    document.removeEventListener('visibilitychange', onChange);
  };
}

function getSnapshot(): string {
  return localToday();
}

// サーバー（Netlify のランタイムは UTC）では利用者の日付が分からないため未確定とする。
// サーバーで日付を描画すると，日本時間 0:00〜8:59 にブラウザの日付と食い違い，
// ハイドレーションの不一致になる
function getServerSnapshot(): null {
  return null;
}

/**
 * 今日（ブラウザのローカル時刻）の日付（YYYY-MM-DD）を返すフック
 *
 * - サーバー描画とハイドレーション時の描画では null（未確定）．呼び出し側は null の間は
 *   日付・試合番号を出さず，日付を使う操作（保存等）をさせない
 * - 開いたまま日をまたいでも表示が古い日付のまま残らないよう，一定間隔と画面に戻ったとき
 *   （visibilitychange）に取り直し，変わっていれば再描画する
 * - 再描画のたびにも取り直すため，別の state 更新で再描画されたときも最新の日付になる
 */
export function useLocalToday(): string | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

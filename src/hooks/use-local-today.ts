'use client';

import { useSyncExternalStore } from 'react';

import { LOCAL_TODAY_REFRESH_INTERVAL_MS } from '@/constants/date';
import { localToday } from '@/utils/local-date';

/**
 * 購読中のコンポーネントへの通知先（recheckLocalToday で取り直させるため）．
 * 別のコンポーネントの state 更新による再描画では useLocalToday を使うコンポーネントが
 * 再描画されず，useSyncExternalStore は通知が来るまで前の日付を保つため，明示的に通知する手段が要る
 */
const listeners = new Set<() => void>();

/**
 * 日付の変わり目を拾うきっかけ（一定間隔・画面に戻ったとき）を React に知らせる
 * 日付そのものは getSnapshot で毎回取り直すので，ここでは変化の有無を判定しない
 */
function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  const intervalId = window.setInterval(onChange, LOCAL_TODAY_REFRESH_INTERVAL_MS);
  // スリープ・タブの切り替え中は interval が止まる・間引かれるため，戻った時点で取り直す
  document.addEventListener('visibilitychange', onChange);
  return () => {
    window.clearInterval(intervalId);
    document.removeEventListener('visibilitychange', onChange);
    listeners.delete(onChange);
  };
}

/**
 * useLocalToday を使っているコンポーネントに日付を今すぐ取り直させる
 *
 * 一定間隔の取り直しを待たずに最新の日付を出したい操作（保存の確認ダイアログを開く等）の
 * 直前に呼ぶ．日付が変わっていなければ再描画されない
 */
export function recheckLocalToday(): void {
  for (const listener of listeners) listener();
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

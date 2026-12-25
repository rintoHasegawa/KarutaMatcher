'use client';

import { useCallback, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';

import {
  isSameHistoryFilter,
  normalizeHistoryFilter,
  parseHistoryFilter,
  toHistorySearch,
} from '../utils/history-filter-query';
import type { HistoryFilter } from '../utils/types';

/**
 * 対戦履歴の絞り込みの条件を URL のクエリに残し，再読み込み・ブラウザの「戻る」で同じ条件に戻せるようにする
 * @param filter - 今の条件
 * @param setFilter - 条件を変える関数（参照が変わらないもの）
 * @returns 条件を変えて URL にも反映する関数．同じ条件を渡しても setFilter を呼ぶ（取得のやり直しに使えるようにするため）
 */
export function useHistoryFilterUrl(
  filter: HistoryFilter,
  setFilter: (filter: HistoryFilter) => void,
): (filter: HistoryFilter) => void {
  const searchParams = useSearchParams();

  // この画面を開いたまま URL だけが変わったとき（ヘッダーの「対戦履歴」を押した等）に条件を合わせる．
  // searchParams は遅れて更新されるため，続けて操作したときに前の条件へ戻さないよう，実際の URL と比べる
  useEffect(() => {
    const current = parseHistoryFilter(new URLSearchParams(window.location.search));
    if (!isSameHistoryFilter(current, filter)) setFilter(current);
  }, [searchParams, filter, setFilter]);

  return useCallback(
    (next: HistoryFilter) => {
      const normalized = normalizeHistoryFilter(next);
      const { pathname, search } = window.location;
      // 条件を変えるたびに「戻る」の回数が増えないよう，履歴には積まない．
      // 上の effect が前の条件に戻さないよう，state より先に URL を変える
      window.history.replaceState(null, '', `${pathname}${toHistorySearch(normalized, search)}`);
      setFilter(normalized);
    },
    [setFilter],
  );
}

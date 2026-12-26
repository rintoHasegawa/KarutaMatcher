'use client';

import { useCallback, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';

import type { FilterQuery } from '../utils/filter-query';

/**
 * 絞り込みの条件を URL のクエリに残し，再読み込み・ブラウザの「戻る」で同じ条件に戻せるようにする
 * @param query - 条件と URL の対応（参照が変わらないもの）
 * @param filter - 今の条件
 * @param setFilter - 条件を変える関数（参照が変わらないもの）
 * @returns 条件を変えて URL にも反映する関数．同じ条件を渡しても setFilter を呼ぶ（取得のやり直しに使えるようにするため）
 */
export function useFilterUrl<T>(
  query: FilterQuery<T>,
  filter: T,
  setFilter: (filter: T) => void,
): (filter: T) => void {
  const searchParams = useSearchParams();

  // この画面を開いたまま URL だけが変わったとき（ヘッダーの同じ画面のリンクを押した等）に条件を合わせる．
  // searchParams は遅れて更新されるため，続けて操作したときに前の条件へ戻さないよう，実際の URL と比べる
  useEffect(() => {
    const current = query.parse(new URLSearchParams(window.location.search));
    if (!query.isSame(current, filter)) setFilter(current);
  }, [searchParams, query, filter, setFilter]);

  return useCallback(
    (next: T) => {
      const normalized = query.normalize(next);
      const { pathname, search } = window.location;
      // 条件を変えるたびに「戻る」の回数が増えないよう，履歴には積まない．
      // 上の effect が前の条件に戻さないよう，state より先に URL を変える
      window.history.replaceState(null, '', `${pathname}${query.toSearch(normalized, search)}`);
      setFilter(normalized);
    },
    [query, setFilter],
  );
}

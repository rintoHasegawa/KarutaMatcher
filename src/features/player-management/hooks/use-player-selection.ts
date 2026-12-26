'use client';

import { useState } from 'react';

/**
 * 選手一覧の行の選択．検索・絞り込み・取り直しで見えなくなった選手は選択から外す
 * （見えない選手を変えないため．再び見えても選択は戻さない）
 * @param visibleIds - 画面に出ている選手の ID
 */
export function usePlayerSelection(visibleIds: readonly string[]) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const visibleSelected = visibleIds.filter((id) => selected.has(id));
  if (visibleSelected.length !== selected.size) setSelected(new Set(visibleSelected));

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  const isAllSelected = visibleIds.length > 0 && visibleSelected.length === visibleIds.length;

  /** 表示中の全員を選ぶ（全員を選んでいれば，すべて外す） */
  function toggleAll() {
    setSelected(new Set(isAllSelected ? [] : visibleIds));
  }

  function clear() {
    setSelected(new Set());
  }

  return { selectedIds: visibleSelected, isAllSelected, toggle, toggleAll, clear };
}

/** 選手一覧の行の選択と，その操作 */
export type PlayerSelection = ReturnType<typeof usePlayerSelection>;

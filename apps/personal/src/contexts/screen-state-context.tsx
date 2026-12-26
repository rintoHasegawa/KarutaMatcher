'use client';

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

import {
  HISTORY_DAYS_PER_PAGE,
  OPPONENTS_PER_PAGE,
  TREND_MONTHS_PER_PAGE,
} from '@personal/constants/records';
import type { ResultFilter } from '@personal/utils/history-filter';
import type { OpponentSort } from '@personal/utils/opponents';

/** 推移の画面の表示の種類 */
export type TrendTab = 'month' | 'calendar' | 'detail';

/** 画面ごとの検索・並べ替え・広げた件数など（別の画面へ移って戻っても残すもの） */
type ScreenStates = {
  history: { result: ResultFilter; keyword: string; visibleDays: number };
  opponents: { keyword: string; sort: OpponentSort; visibleCount: number };
  trend: {
    tab: TrendTab;
    visibleMonths: number;
    /** カレンダーで見ている月（YYYY-MM．null は最後に練習した月） */
    calendarMonth: string | null;
    /** カレンダーで選んだ日（YYYY-MM-DD） */
    calendarDate: string | null;
  };
};

const INITIAL_STATES: ScreenStates = {
  history: { result: 'all', keyword: '', visibleDays: HISTORY_DAYS_PER_PAGE },
  opponents: { keyword: '', sort: 'matches', visibleCount: OPPONENTS_PER_PAGE },
  trend: {
    tab: 'month',
    visibleMonths: TREND_MONTHS_PER_PAGE,
    calendarMonth: null,
    calendarDate: null,
  },
};

type ScreenStateContextValue = {
  states: ScreenStates;
  update: <K extends keyof ScreenStates>(screen: K, patch: Partial<ScreenStates[K]>) => void;
};

const ScreenStateContext = createContext<ScreenStateContextValue | null>(null);

/** 画面ごとの状態を，画面が切り替わっても消えない場所で持つ */
export function ScreenStateProvider({ children }: { children: ReactNode }) {
  const [states, setStates] = useState(INITIAL_STATES);
  const update = useCallback<ScreenStateContextValue['update']>(
    (screen, patch) => setStates((prev) => ({ ...prev, [screen]: { ...prev[screen], ...patch } })),
    [],
  );
  return <ScreenStateContext value={{ states, update }}>{children}</ScreenStateContext>;
}

/** 画面の状態と，その一部を変える関数を返す */
export function useScreenState<K extends keyof ScreenStates>(
  screen: K,
): [ScreenStates[K], (patch: Partial<ScreenStates[K]>) => void] {
  const context = useContext(ScreenStateContext);
  if (!context) throw new Error('useScreenState は ScreenStateProvider の中で使ってください');
  const { states, update } = context;
  return [states[screen], (patch) => update(screen, patch)];
}

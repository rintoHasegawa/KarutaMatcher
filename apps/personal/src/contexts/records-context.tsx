'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { useRefreshableRecords } from '@personal/hooks/use-refreshable-records';
import {
  FILTER_NOT_READ,
  readStoredFilter,
  subscribeStoredFilter,
  writeStoredFilter,
} from '@personal/lib/filter-storage';
import type { MatchRecord, PersonalRecords, RestRecord } from '@personal/types/records';
import { isInRange, PERIOD_OPTIONS, periodRange } from '@personal/utils/period';
import {
  ALL_CLUBS,
  DEFAULT_FILTER,
  parseStoredFilter,
  serializeFilter,
  type RecordsFilter,
} from '@personal/utils/stored-filter';

type RecordsContextValue = RecordsFilter & {
  records: PersonalRecords;
  /** 保存した絞り込みを読み終えたか（読むまでは，絞り込む前の数字を見せない） */
  isFilterReady: boolean;
  updateFilter: (patch: Partial<RecordsFilter>) => void;
  resetFilter: () => void;
  /** 記録の読み直し */
  refresh: () => void;
  refreshing: boolean;
  /** 最後の読み直しに失敗し，前の記録を出しているか */
  refreshFailed: boolean;
  /** 選んでいるかるた会の記録（期間では絞り込まない） */
  clubMatches: MatchRecord[];
  clubRests: RestRecord[];
  /** 選んでいるかるた会・期間の記録 */
  matches: MatchRecord[];
  rests: RestRecord[];
  /** 選んでいるかるた会の名前（合算のときは null） */
  clubLabel: string | null;
  /** 選んでいる期間の表記（全期間のときは null） */
  periodLabel: string | null;
  /** 選んでいる条件の表記（「今年度」「全期間・○○かるた会」） */
  scopeLabel: string;
};

const RecordsContext = createContext<RecordsContextValue | null>(null);

/** 自分の記録と，画面をまたいで共通の絞り込み（かるた会・期間）を配る */
export function RecordsProvider({
  initialRecords,
  children,
}: {
  initialRecords: PersonalRecords;
  children: ReactNode;
}) {
  const { records, refresh, refreshing, refreshFailed } = useRefreshableRecords(initialRecords);
  const stored = useSyncExternalStore(
    subscribeStoredFilter,
    readStoredFilter,
    () => FILTER_NOT_READ,
  );
  const filter = useMemo(() => parseStoredFilter(stored ?? null, records), [stored, records]);

  const updateFilter = useCallback(
    (patch: Partial<RecordsFilter>) =>
      writeStoredFilter(serializeFilter({ ...filter, ...patch }, records.userId)),
    [filter, records.userId],
  );
  const resetFilter = useCallback(() => updateFilter(DEFAULT_FILTER), [updateFilter]);

  const value = useMemo<RecordsContextValue>(() => {
    const { clubId, period, customRange } = filter;
    const inClub = (record: { clubId: string }) => clubId === ALL_CLUBS || record.clubId === clubId;
    const range = periodRange(period, records.today, customRange);
    const inPeriod = (record: { date: string }) => isInRange(record.date, range);
    const clubMatches = records.matches.filter(inClub);
    const clubRests = records.rests.filter(inClub);
    const clubLabel = records.clubs.find((club) => club.id === clubId)?.name ?? null;
    const customLabel = `${range.from ?? ''}〜${range.to ?? ''}`.replaceAll('-', '/');
    const optionLabel = PERIOD_OPTIONS.find((option) => option.value === period)?.label ?? null;
    // 「期間を指定」を選んだだけで日付が空欄なら，全期間と同じ
    const isAllPeriod = range.from === null && range.to === null;
    const periodLabel = isAllPeriod ? null : period === 'custom' ? customLabel : optionLabel;

    return {
      records,
      ...filter,
      isFilterReady: stored !== FILTER_NOT_READ,
      updateFilter,
      resetFilter,
      refresh,
      refreshing,
      refreshFailed,
      clubMatches,
      clubRests,
      matches: clubMatches.filter(inPeriod),
      rests: clubRests.filter(inPeriod),
      clubLabel,
      periodLabel,
      scopeLabel: [periodLabel ?? '全期間', clubLabel].filter(Boolean).join('・'),
    };
  }, [records, filter, stored, updateFilter, resetFilter, refresh, refreshing, refreshFailed]);

  return <RecordsContext value={value}>{children}</RecordsContext>;
}

/** 自分の記録と絞り込みを読む（RecordsProvider の中で使う） */
export function useRecords(): RecordsContextValue {
  const value = useContext(RecordsContext);
  if (!value) throw new Error('useRecords は RecordsProvider の中で使ってください');
  return value;
}

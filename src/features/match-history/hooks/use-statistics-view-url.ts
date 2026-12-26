'use client';

import { useState } from 'react';

import { STATISTICS_VIEW_QUERY, type StatisticsViewMode } from '../utils/statistics-view-query';
import { useFilterUrl } from './use-filter-url';

/**
 * 統計の表示（成績・対戦表）を URL のクエリに残す（詳しい動作は `useFilterUrl`）．
 * 期間・状態と違って統計の取り直しが要らないため，`useStatisticsFilterUrl` とは別に持つ
 * @param initialViewMode - 最初に開くときの表示（URL から読んだもの）
 */
export function useStatisticsViewUrl(initialViewMode: StatisticsViewMode) {
  const [viewMode, setViewMode] = useState(initialViewMode);
  const applyViewMode = useFilterUrl(STATISTICS_VIEW_QUERY, viewMode, setViewMode);
  return { viewMode, applyViewMode };
}

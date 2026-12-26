import type { PlayerStatistics } from '@/types/statistics';

/** 選手ごとの統計（既定は対戦の無い選手．必要な値だけ上書きする） */
export function createPlayerStatistics(overrides?: Partial<PlayerStatistics>): PlayerStatistics {
  return {
    playerId: 'p1',
    playerName: 'テスト選手',
    playerNameKana: 'てすとせんしゅ',
    isDeleted: false,
    rank: 'C',
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    unrecorded: 0,
    winRate: 0,
    attendanceDays: 0,
    rests: 0,
    headToHead: [],
    gradeStats: [],
    monthlyStats: [],
    ...overrides,
  };
}

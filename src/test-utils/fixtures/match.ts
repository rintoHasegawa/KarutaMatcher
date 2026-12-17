import type { Database } from '@/types/database';

type Match = Database['public']['Tables']['matches']['Row'];

export function createMatch(overrides?: Partial<Match>): Match {
  return {
    id: crypto.randomUUID(),
    org_id: 'test-org-id',
    date: '2026-03-15',
    match_no: 1,
    player1_id: 'player-1',
    player2_id: 'player-2',
    player1_rank: 'F',
    player2_rank: 'F',
    winner_id: null,
    card_diff: null,
    note: '',
    is_locked: false,
    updated_by: null,
    team_match_id: null,
    ...overrides,
  };
}

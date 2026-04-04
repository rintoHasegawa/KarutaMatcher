import type { Database } from '@/types/database';

type Player = Database['public']['Tables']['players']['Row'];

export function createPlayer(overrides?: Partial<Player>): Player {
  return {
    id: crypto.randomUUID(),
    org_id: 'test-org-id',
    name: 'テスト選手',
    name_kana: 'テストセンシュ',
    grade_option_id: null,
    rank: 'C',
    is_guest: false,
    is_active: true,
    guest_org_name: null,
    deleted_at: null,
    updated_by: null,
    ...overrides,
  };
}

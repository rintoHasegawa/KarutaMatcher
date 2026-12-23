import type { PlayerWithGrade } from '@/features/player-management/hooks/use-players';
import type { Player } from '@/types/tables';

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

/**
 * 選手一覧の行（区分付きの選手）を作る
 * @param grade - 区分（grade_option_id と grade_options の両方に入れる．null なら未設定）
 */
export function createPlayerWithGrade(
  overrides?: Partial<Player>,
  grade: { id: string; label: string; sort_order: number } | null = null,
): PlayerWithGrade {
  return {
    ...createPlayer(overrides),
    grade_option_id: grade?.id ?? null,
    grade_options: grade && { label: grade.label, sort_order: grade.sort_order },
  };
}

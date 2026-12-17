import { describe, expect, test } from 'vitest';

import {
  actorLabel,
  describeChange,
  describeRestoreItem,
  diffFields,
  formatValue,
  isRestorableChange,
  recordTitle,
} from './describe-change';
import type { AuditChange, AuditNames, AuditOperation, RestoreItem } from './types';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const GONE = '99999999-9999-4999-8999-999999999999';
const G1 = 'eeeeeeee-1111-4111-8111-111111111111';
const T0 = 'aaaaaaaa-0000-4000-8000-000000000000';
const T1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';

const NAMES: AuditNames = {
  players: { [P1]: '山田', [P2]: '佐藤' },
  gradeOptions: { [G1]: '一般' },
  gradeTemplates: { [T0]: '標準', [T1]: 'かるた会用' },
  users: { [U1]: '山田太郎' },
};

function change(overrides: Partial<AuditChange>): AuditChange {
  return {
    seq: 1,
    action: 'UPDATE',
    tableName: 'matches',
    recordId: 'r1',
    oldData: null,
    newData: null,
    createdAt: '2026-12-16T05:20:00Z',
    ...overrides,
  };
}

const MATCH = { id: 'm1', org_id: 'o1', date: '2026-12-16', match_no: 3, player1_id: P1, player2_id: P2 };

describe('formatValue: ID は名前で表示する', () => {
  test('選手・区分・テンプレート・利用者の ID を名前にする', () => {
    expect(formatValue('matches', 'winner_id', P1, NAMES)).toBe('山田');
    expect(formatValue('players', 'grade_option_id', G1, NAMES)).toBe('一般');
    expect(formatValue('organizations', 'grade_template_id', T1, NAMES)).toBe('かるた会用');
    expect(formatValue('memberships', 'user_id', U1, NAMES)).toBe('山田太郎');
  });

  test('名前が引けない ID は ID を出さず「（不明）」，利用者は「退会済みユーザー」', () => {
    expect(formatValue('matches', 'winner_id', GONE, NAMES)).toBe('（不明）');
    expect(formatValue('memberships', 'user_id', GONE, NAMES)).toBe('退会済みユーザー');
  });

  test('未設定は「（なし）」', () => {
    expect(formatValue('matches', 'winner_id', null, NAMES)).toBe('（なし）');
    expect(formatValue('matches', 'note', '', NAMES)).toBe('（なし）');
  });

  test('級・権限・日付・枚数差を読める形にする', () => {
    expect(formatValue('players', 'rank', 'A', NAMES)).toBe('A級');
    expect(formatValue('memberships', 'role', 'viewer', NAMES)).toBe('閲覧メンバー');
    expect(formatValue('matches', 'date', '2026-12-16', NAMES)).toBe('2026/12/16');
    expect(formatValue('matches', 'card_diff', 3, NAMES)).toBe('3枚');
  });
});

describe('diffFields', () => {
  test('変わった列だけを出し，ID・所属・最終更新者などの技術的な列は出さない', () => {
    const diffs = diffFields(
      'players',
      { id: P1, org_id: 'o1', updated_by: U1, name: '山田', rank: 'B' },
      { id: P1, org_id: 'o1', updated_by: 'other', name: '山田', rank: 'A' },
      NAMES,
    );
    expect(diffs).toEqual([{ field: 'rank', label: '級', before: 'B級', after: 'A級' }]);
  });

  test('作成（変更前なし）は全列を出す', () => {
    const diffs = diffFields('players', null, { id: P1, name: '山田', rank: 'A' }, NAMES);
    expect(diffs.map((d) => d.field)).toEqual(['name', 'rank']);
  });
});

describe('describeChange', () => {
  test('対戦の結果の初回記録', () => {
    const text = describeChange(
      change({
        oldData: { ...MATCH, winner_id: null, card_diff: null },
        newData: { ...MATCH, winner_id: P1, card_diff: 3 },
      }),
      NAMES,
    );
    expect(text).toBe('2026/12/16 第3試合 山田 vs 佐藤 の結果を記録（山田 の勝ち・3枚差）');
  });

  test('選手を削除済みにする', () => {
    const text = describeChange(
      change({
        tableName: 'players',
        oldData: { id: P1, name: '山田', deleted_at: null },
        newData: { id: P1, name: '山田', deleted_at: '2026-12-16T05:00:00Z' },
      }),
      NAMES,
    );
    expect(text).toBe('選手 山田 を削除');
  });

  test('対戦の削除・作成', () => {
    expect(describeChange(change({ action: 'DELETE', oldData: MATCH }), NAMES)).toBe(
      '2026/12/16 第3試合 山田 vs 佐藤 を削除',
    );
    expect(describeChange(change({ action: 'INSERT', newData: MATCH }), NAMES)).toBe(
      '2026/12/16 第3試合 山田 vs 佐藤 を追加',
    );
  });

  test('休みの選手の変更', () => {
    const text = describeChange(
      change({
        tableName: 'match_rests',
        oldData: { date: '2026-12-16', match_no: 3, player_id: P1 },
        newData: { date: '2026-12-16', match_no: 3, player_id: P2 },
      }),
      NAMES,
    );
    expect(text).toBe('2026/12/16 第3試合 の休みを 山田→佐藤 に変更');
  });

  test('メンバーの権限変更（利用者は表示名）', () => {
    const text = describeChange(
      change({
        tableName: 'memberships',
        oldData: { user_id: U1, role: 'viewer' },
        newData: { user_id: U1, role: 'editor' },
      }),
      NAMES,
    );
    expect(text).toBe('メンバー 山田太郎 の権限を 閲覧メンバー→編集メンバー');
  });

  test('技術的な語（テーブル名・ID）を出さない', () => {
    const text = describeChange(change({ action: 'DELETE', oldData: MATCH }), NAMES);
    expect(text).not.toMatch(/matches|m1|o1/);
  });
});

describe('actorLabel', () => {
  test('表示名・退会済みユーザー・システム', () => {
    expect(actorLabel({ userId: U1, actorType: 'user' }, NAMES)).toBe('山田太郎');
    expect(actorLabel({ userId: GONE, actorType: 'user' }, NAMES)).toBe('退会済みユーザー');
    // ユーザーが消えて user_id が NULL になった利用者の操作
    expect(actorLabel({ userId: null, actorType: 'user' }, NAMES)).toBe('退会済みユーザー');
    expect(actorLabel({ userId: null, actorType: 'system' }, NAMES)).toBe('システム');
  });
});

describe('isRestorableChange', () => {
  test('選手・対戦・休み・区分・テンプレートは戻せる', () => {
    for (const tableName of ['players', 'matches', 'match_rests', 'grade_options', 'grade_templates']) {
      expect(isRestorableChange(change({ tableName }))).toBe(true);
    }
  });

  test('メンバーは戻せない', () => {
    expect(isRestorableChange(change({ tableName: 'memberships' }))).toBe(false);
  });

  test('かるた会の設定は区分テンプレートの選択が変わった行だけ戻せる', () => {
    expect(
      isRestorableChange(
        change({
          tableName: 'organizations',
          oldData: { grade_template_id: T0, name: 'a' },
          newData: { grade_template_id: T1, name: 'a' },
        }),
      ),
    ).toBe(true);
    expect(
      isRestorableChange(
        change({
          tableName: 'organizations',
          oldData: { grade_template_id: T0, name: 'a', sort_order: ['name'] },
          newData: { grade_template_id: T0, name: 'b', sort_order: ['rank'] },
        }),
      ),
    ).toBe(false);
  });
});

describe('describeRestoreItem', () => {
  function item(overrides: Partial<RestoreItem>): RestoreItem {
    return {
      tableName: 'matches',
      recordId: 'r1',
      kind: 'update',
      status: 'ok',
      reason: null,
      current: null,
      target: null,
      ...overrides,
    };
  }

  test('区分テンプレートの選択を戻す', () => {
    const text = describeRestoreItem(
      item({ tableName: 'organizations', current: { grade_template_id: T1 }, target: { grade_template_id: T0 } }),
      NAMES,
    );
    expect(text).toBe('使用する区分テンプレートを 標準 に戻す（現在: かるた会用）');
  });

  test('再作成・削除', () => {
    expect(describeRestoreItem(item({ kind: 'insert', target: MATCH }), NAMES)).toBe(
      '2026/12/16 第3試合 山田 vs 佐藤 を元に戻す（再作成）',
    );
    expect(describeRestoreItem(item({ kind: 'delete', current: MATCH }), NAMES)).toBe(
      '2026/12/16 第3試合 山田 vs 佐藤 を削除',
    );
  });
});

describe('recordTitle', () => {
  function op(changes: AuditChange[]): AuditOperation {
    return {
      operationId: 'x',
      userId: U1,
      actorType: 'user',
      lastSeq: 1,
      startedAt: '2026-12-16T05:20:00Z',
      changeCount: changes.length,
      tables: [],
      restoreOf: null,
      changes,
    };
  }

  test('選手は「山田さん」（削除された行でも変更前の値から名前を出す）', () => {
    const operations = [op([change({ tableName: 'players', action: 'DELETE', oldData: { id: P1, name: '山田' } })])];
    expect(recordTitle('players', operations, NAMES)).toBe('山田さん');
  });

  test('対戦は日付・試合番号・対戦者', () => {
    const operations = [op([change({ action: 'INSERT', newData: MATCH })])];
    expect(recordTitle('matches', operations, NAMES)).toBe('2026/12/16 第3試合 山田 vs 佐藤');
  });

  test('履歴が無ければ null', () => {
    expect(recordTitle('players', [], NAMES)).toBeNull();
  });
});

// Issue #207: 団体戦の操作を変更履歴に表示する
describe('団体戦（team_matches）', () => {
  const TEAM = { id: 't1', org_id: 'o1', date: '2026-12-16', team1_name: '東京', team2_name: '大阪' };

  test('作成・削除は日付とチーム名で書く', () => {
    const created = describeChange(change({ action: 'INSERT', tableName: 'team_matches', newData: TEAM }), NAMES);
    expect(created).toContain('2026/12/16');
    expect(created).toContain('団体戦');
    expect(created).toContain('東京 vs 大阪');
    const deleted = describeChange(change({ action: 'DELETE', tableName: 'team_matches', oldData: TEAM }), NAMES);
    expect(deleted).toContain('東京 vs 大阪');
  });

  test('団体戦の削除は「… を解除」と書く（「削除」と書かない）', () => {
    const deleted = describeChange(change({ action: 'DELETE', tableName: 'team_matches', oldData: TEAM }), NAMES);
    expect(deleted).toMatch(/2026\/12\/16.*東京 vs 大阪 を解除$/);
    expect(deleted).not.toContain('削除');
  });

  test('他のテーブルの削除は従来どおり「削除」', () => {
    expect(describeChange(change({ action: 'DELETE', oldData: MATCH }), NAMES)).toBe(
      '2026/12/16 第3試合 山田 vs 佐藤 を削除',
    );
  });

  test('復元のプレビューでも団体戦の delete は「… を解除」（他のテーブルは「削除」）', () => {
    const base = { recordId: 'r1', status: 'ok', reason: null, target: null } as const;
    const team = describeRestoreItem({ ...base, tableName: 'team_matches', kind: 'delete', current: TEAM } as RestoreItem, NAMES);
    expect(team).toMatch(/2026\/12\/16.*東京 vs 大阪 を解除$/);
    expect(team).not.toContain('削除');
    const match = describeRestoreItem({ ...base, tableName: 'matches', kind: 'delete', current: MATCH } as RestoreItem, NAMES);
    expect(match).toBe('2026/12/16 第3試合 山田 vs 佐藤 を削除');
  });

  test('チーム名の変更は項目名と新旧の名前を書く（ID・テーブル名を出さない）', () => {
    const text = describeChange(
      change({ tableName: 'team_matches', oldData: TEAM, newData: { ...TEAM, team2_name: '神戸' } }),
      NAMES,
    );
    expect(text).toContain('チームB');
    expect(text).toContain('大阪');
    expect(text).toContain('神戸');
    expect(text).not.toMatch(/team_matches|team2_name|t1|o1/);
  });

  test('対戦を団体戦に入れる変更は ID を出さず「団体戦」と書く', () => {
    const text = describeChange(
      change({ oldData: { ...MATCH, team_match_id: null }, newData: { ...MATCH, team_match_id: 't1' } }),
      NAMES,
    );
    expect(text).toContain('団体戦');
    expect(text).not.toContain('t1');
  });

  test('団体戦の変更は復元できる', () => {
    expect(isRestorableChange(change({ tableName: 'team_matches', oldData: TEAM, newData: TEAM }))).toBe(true);
  });
});

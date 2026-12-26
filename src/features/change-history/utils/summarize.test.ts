// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { operationCategory, summarizeOperation, summarizeRestore } from './summarize';
import type { AuditChange, AuditNames, AuditOperation, RestoreItem } from './types';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const P3 = '33333333-3333-4333-8333-333333333333';
const T0 = 'aaaaaaaa-0000-4000-8000-000000000000';
const T1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const U2 = 'bbbbbbbb-2222-4222-8222-222222222222';
const OP = 'cccccccc-1111-4111-8111-111111111111';

const NAMES: AuditNames = {
  players: { [P1]: '山田', [P2]: '佐藤', [P3]: '鈴木' },
  gradeOptions: {},
  gradeTemplates: { [T0]: '標準', [T1]: 'かるた会用' },
  users: { [U1]: '山田太郎', [U2]: 'taro@example.com' },
};

let seq = 0;
function change(overrides: Partial<AuditChange>): AuditChange {
  seq += 1;
  return {
    seq,
    action: 'INSERT',
    tableName: 'matches',
    recordId: `r${seq}`,
    oldData: null,
    newData: null,
    createdAt: '2026-12-16T05:20:00Z',
    ...overrides,
  };
}

function operation(changes: AuditChange[], overrides: Partial<AuditOperation> = {}): AuditOperation {
  return {
    operationId: OP,
    userId: U1,
    actorType: 'user',
    lastSeq: Math.max(0, ...changes.map((c) => c.seq)),
    startedAt: '2026-12-16T05:20:00Z',
    changeCount: changes.length,
    tables: [...new Set(changes.map((c) => c.tableName))],
    restoreOf: null,
    changes,
    ...overrides,
  };
}

function matchData(overrides: Record<string, unknown> = {}) {
  return { date: '2026-12-16', match_no: 3, player1_id: P1, player2_id: P2, winner_id: null, card_diff: null, ...overrides };
}

function matchInserts(n: number): AuditChange[] {
  return Array.from({ length: n }, (_, i) => change({ newData: matchData({ match_no: i + 1 }) }));
}

function playerInsert(name: string): AuditChange {
  return change({ tableName: 'players', newData: { id: crypto.randomUUID(), name, deleted_at: null } });
}

describe('summarizeOperation: 仕様の例', () => {
  test('対戦 20 件の作成は「対戦を 20 件作成」', () => {
    expect(summarizeOperation(operation(matchInserts(20)), NAMES)).toBe('対戦を 20 件作成');
  });

  test('選手 1 人の級の変更は「山田さんの級を B級→A級 に変更」', () => {
    const op = operation([
      change({
        tableName: 'players',
        action: 'UPDATE',
        oldData: { id: P1, name: '山田', rank: 'B', deleted_at: null },
        newData: { id: P1, name: '山田', rank: 'A', deleted_at: null },
      }),
    ]);
    expect(summarizeOperation(op, NAMES)).toBe('山田さんの級を B級→A級 に変更');
  });

  test('区分テンプレートの適用（区分の作り直しを含む）は「区分テンプレートを『かるた会用』に変更」の 1 文', () => {
    const op = operation([
      change({ tableName: 'grade_templates', newData: { id: T1, name: 'かるた会用' } }),
      change({ tableName: 'grade_options', newData: { label: '一般', template_id: T1 } }),
      change({ tableName: 'grade_options', newData: { label: '学生', template_id: T1 } }),
      change({
        tableName: 'organizations',
        action: 'UPDATE',
        oldData: { name: '会', grade_template_id: T0 },
        newData: { name: '会', grade_template_id: T1 },
      }),
      change({ tableName: 'grade_templates', action: 'DELETE', oldData: { id: T0, name: '標準' } }),
    ]);
    expect(summarizeOperation(op, NAMES)).toBe('区分テンプレートを『かるた会用』に変更');
  });

  test('並び順の変更は「並び順を『名前・級・区分』から『級・名前・区分』に変更」', () => {
    const op = operation([
      change({
        tableName: 'organizations',
        action: 'UPDATE',
        oldData: { name: '会', sort_order: ['name', 'rank', 'grade'] },
        newData: { name: '会', sort_order: ['rank', 'name', 'grade'] },
      }),
    ]);
    expect(summarizeOperation(op, NAMES)).toBe('並び順を『名前・級・区分』から『級・名前・区分』に変更');
  });
});

describe('summarizeOperation: 名前と件数', () => {
  test('1〜3 件は名前で書く（選手はさん付け）', () => {
    const op = operation([playerInsert('山田'), playerInsert('佐藤'), playerInsert('鈴木')]);
    expect(summarizeOperation(op, NAMES)).toBe('山田さん・佐藤さん・鈴木さんを登録');
  });

  test('4 件以上は件数で書く', () => {
    const op = operation([playerInsert('a'), playerInsert('b'), playerInsert('c'), playerInsert('d')]);
    expect(summarizeOperation(op, NAMES)).toBe('選手 4 人を登録');
  });

  test('対戦 1 件は日付・試合番号・対戦者で書く', () => {
    const op = operation([change({ action: 'DELETE', oldData: matchData() })]);
    expect(summarizeOperation(op, NAMES)).toBe('2026/12/16 第3試合 山田 vs 佐藤 を削除');
  });

  test('changes が一部だけでも件数は changeCount（操作全体の件数）で書く', () => {
    const op = operation(matchInserts(20), { changeCount: 50 });
    expect(summarizeOperation(op, NAMES)).toBe('対戦を 50 件作成');
  });

  // 一覧に届く変更は 1 操作 200 件まで（Issue #426）
  const player = (deletedAt: string | null) => ({ name: '山田', deleted_at: deletedAt });
  const DELETED_AT = '2026-12-16T05:20:00Z';
  test.each<[string, Partial<AuditChange>]>([
    ['選手 220 人を登録', { newData: player(null) }],
    ['選手 220 人を削除', { action: 'UPDATE', oldData: player(null), newData: player(DELETED_AT) }],
    ['選手 220 人の削除を取り消し', { action: 'UPDATE', oldData: player(DELETED_AT), newData: player(null) }],
    ['選手 220 人を完全に削除', { action: 'DELETE', oldData: player(DELETED_AT) }],
  ])('届いた選手の変更が 200 人分だけでも「%s」と全体の人数で書く', (expected, overrides) => {
    const changes = Array.from({ length: 200 }, () => change({ tableName: 'players', ...overrides }));
    expect(summarizeOperation(operation(changes, { changeCount: 220 }), NAMES)).toBe(expected);
  });

  // 1 回の insert で登録するため，変更はすべて同じ操作に入る（届くのは先頭の 200 件まで）
  test('まとめて登録は，出欠の照合が続いても「選手 150 人を登録」と書き，選手の操作として扱う', () => {
    const rematched = Array.from({ length: 50 }, () =>
      change({
        tableName: 'attendance_responses',
        action: 'UPDATE',
        oldData: { name: '山田', player_id: null },
        newData: { name: '山田', player_id: P1 },
      }),
    );
    const changes = [...Array.from({ length: 150 }, (_, i) => playerInsert(`選手${i}`)), ...rematched];

    expect(summarizeOperation(operation(changes.slice(0, 150)), NAMES)).toBe('選手 150 人を登録');
    const withRematch = operation(changes, { changeCount: 280 });
    expect(summarizeOperation(withRematch, NAMES)).toMatch(/^選手 150 人を登録/);
    expect(operationCategory(withRematch)).toBe('player');
  });

  test('種類は多い順に 2 つまで書き，残りは「ほか」', () => {
    const op = operation([
      playerInsert('山田'),
      ...matchInserts(3),
      change({ action: 'DELETE', oldData: matchData() }),
      change({ action: 'DELETE', oldData: matchData({ match_no: 4 }) }),
    ]);
    expect(summarizeOperation(op, NAMES)).toBe('対戦を 3 件作成、対戦を 2 件削除 ほか');
  });

  test('2 種類だけなら「ほか」を付けない', () => {
    const op = operation([...matchInserts(2), playerInsert('山田')]);
    expect(summarizeOperation(op, NAMES)).toBe('対戦を 2 件作成、山田さんを登録');
  });
});

describe('summarizeOperation: 対戦結果・選手削除・休み', () => {
  test('未記録 → 記録は「結果を記録」，記録済みの書き換えは「結果を修正」', () => {
    const record = operation([
      change({ action: 'UPDATE', oldData: matchData(), newData: matchData({ winner_id: P1, card_diff: 3 }) }),
    ]);
    const fix = operation([
      change({
        action: 'UPDATE',
        oldData: matchData({ winner_id: P1, card_diff: 3 }),
        newData: matchData({ winner_id: P2, card_diff: 3 }),
      }),
    ]);
    expect(summarizeOperation(record, NAMES)).toBe('2026/12/16 第3試合 山田 vs 佐藤 の結果を記録');
    expect(summarizeOperation(fix, NAMES)).toBe('2026/12/16 第3試合 山田 vs 佐藤 の結果を修正');
  });

  test('選手を削除済みにする・取り消す', () => {
    const del = operation([
      change({
        tableName: 'players',
        action: 'UPDATE',
        oldData: { id: P1, name: '山田', deleted_at: null },
        newData: { id: P1, name: '山田', deleted_at: '2026-12-16T05:00:00Z' },
      }),
    ]);
    const undel = operation([
      change({
        tableName: 'players',
        action: 'UPDATE',
        oldData: { id: P1, name: '山田', deleted_at: '2026-12-16T05:00:00Z' },
        newData: { id: P1, name: '山田', deleted_at: null },
      }),
    ]);
    expect(summarizeOperation(del, NAMES)).toBe('山田さんを削除');
    expect(summarizeOperation(undel, NAMES)).toBe('山田さんの削除を取り消し');
  });

  test('休みの選手の変更は「… の休みを 山田→佐藤 に変更」', () => {
    const op = operation([
      change({
        tableName: 'match_rests',
        action: 'UPDATE',
        oldData: { date: '2026-12-16', match_no: 3, player_id: P1 },
        newData: { date: '2026-12-16', match_no: 3, player_id: P2 },
      }),
    ]);
    expect(summarizeOperation(op, NAMES)).toBe('2026/12/16 第3試合 の休みを 山田→佐藤 に変更');
  });
});

describe('summarizeOperation: 元に戻す操作', () => {
  const original = operation(matchInserts(2), { operationId: 'dddddddd-1111-4111-8111-111111111111' });

  test('元の操作が分かれば「山田太郎さんの「対戦を 2 件作成」を元に戻しました」', () => {
    const op = operation([change({ action: 'DELETE', oldData: matchData() })], {
      userId: U2,
      restoreOf: { mode: 'operation', operation_id: original.operationId, user_id: U1 },
      restoredOperation: original,
    });
    expect(summarizeOperation(op, NAMES)).toMatch(/^山田太郎さんの[「『]対戦を 2 件作成[」』]を元に戻しました$/);
  });

  test('メールアドレス・システムの操作者にはさんを付けない', () => {
    const byEmail = operation([], {
      restoreOf: { mode: 'operation', operation_id: OP, user_id: U2 },
      restoredOperation: { ...original, userId: U2 },
    });
    const bySystem = operation([], {
      restoreOf: { mode: 'operation', operation_id: OP, user_id: null },
      restoredOperation: { ...original, userId: null, actorType: 'system' },
    });
    const emailText = summarizeOperation(byEmail, NAMES);
    const systemText = summarizeOperation(bySystem, NAMES);
    expect(emailText).toContain('taro@example.com');
    expect(emailText).not.toContain('taro@example.comさん');
    expect(systemText).toContain('システム');
    expect(systemText).not.toContain('システムさん');
    expect(emailText).toMatch(/を元に戻しました$/);
  });

  test('表示名が「さん」で終わる操作者に「さん」を重ねない', () => {
    const op = operation([], {
      restoreOf: { mode: 'operation', operation_id: OP, user_id: U1 },
      restoredOperation: original,
    });
    const names: AuditNames = { ...NAMES, users: { ...NAMES.users, [U1]: '山田さん' } };
    const text = summarizeOperation(op, names);
    expect(text).toMatch(/^山田さんの[「『]/);
    expect(text).not.toContain('さんさん');
  });

  test('日時を指定して戻した操作は日時（日本時間）と件数', () => {
    const op = operation(matchInserts(2), {
      changeCount: 7,
      restoreOf: { mode: 'since', since: '2026-12-16T05:20:00Z' },
    });
    expect(summarizeOperation(op, NAMES)).toBe('2026/12/16 14:20 以降の変更を元に戻しました（7 件）');
  });

  test('元の操作が引けないときは，この操作で変わった内容で示す（テンプレートの復元）', () => {
    const op = operation(
      [
        change({
          tableName: 'organizations',
          action: 'UPDATE',
          oldData: { grade_template_id: T1 },
          newData: { grade_template_id: T0 },
        }),
      ],
      { restoreOf: { mode: 'operation', operation_id: OP, user_id: U1 }, restoredOperation: null },
    );
    const text = summarizeOperation(op, NAMES);
    expect(text).toContain('元に戻しました');
    expect(text).toContain('区分テンプレートを『標準』に変更');
  });
});

describe('summarizeOperation: 設定済みのテンプレートを別のプリセットに変える（Issue #420）', () => {
  const templateRef = (before: string | null, after: string | null) =>
    change({
      tableName: 'organizations',
      action: 'UPDATE',
      oldData: { name: '会', grade_template_id: before },
      newData: { name: '会', grade_template_id: after },
    });
  const playerGrade = () =>
    change({
      tableName: 'players',
      action: 'UPDATE',
      oldData: { id: P1, name: '山田', grade_option_id: 'g0' },
      newData: { id: P1, name: '山田', grade_option_id: null },
    });
  // 参照を一度 NULL にし，古い区分を消してから，新しいテンプレートを指す
  const switched = () => [
    templateRef(T0, null),
    playerGrade(),
    change({ tableName: 'grade_templates', action: 'DELETE', oldData: { id: T0, name: '標準' } }),
    change({ tableName: 'grade_templates', newData: { id: T1, name: 'かるた会用' } }),
    change({ tableName: 'grade_options', newData: { label: '一般', template_id: T1 } }),
    templateRef(null, T1),
  ];

  test('途中で NULL になっても，最後に設定したテンプレートの名前で書く', () => {
    expect(summarizeOperation(operation(switched()), NAMES)).toBe('区分テンプレートを『かるた会用』に変更');
  });

  test('その操作を元に戻したときの要約にも，設定したテンプレートの名前が出る', () => {
    const op = operation([templateRef(T1, null), templateRef(null, T0)], {
      restoreOf: { mode: 'operation', operation_id: OP, user_id: U1 },
      restoredOperation: operation(switched()),
    });
    expect(summarizeOperation(op, NAMES)).toMatch(
      /^山田太郎さんの[「『]区分テンプレートを『かるた会用』に変更[」』]を元に戻しました$/,
    );
  });

  test('外したときは，選手の区分の変更を伴っても「なし」と書く', () => {
    const op = operation([templateRef(T0, null), playerGrade()]);
    expect(summarizeOperation(op, NAMES)).toBe('区分テンプレートを「なし」に変更');
  });

  test('変更が途中で切れていて，届いた最後の参照が NULL なら，変更後を断定しない', () => {
    const op = operation([templateRef(T0, null), playerGrade()], { changeCount: 230 });
    expect(summarizeOperation(op, NAMES)).toBe('区分テンプレートを変更');
  });

  test('変更が途中で切れていても，設定したテンプレートが届いていれば名前で書く', () => {
    const op = operation(switched(), { changeCount: 230 });
    expect(summarizeOperation(op, NAMES)).toBe('区分テンプレートを『かるた会用』に変更');
  });
});

describe('operationCategory', () => {
  test('元に戻す操作は restore（他のテーブルより優先）', () => {
    expect(operationCategory(operation(matchInserts(1), { restoreOf: { mode: 'since', since: 'x' } }))).toBe(
      'restore',
    );
  });

  test('テーブルごとの種類', () => {
    expect(operationCategory(operation(matchInserts(1)))).toBe('match');
    expect(operationCategory(operation([playerInsert('山田')]))).toBe('player');
    expect(operationCategory(operation([change({ tableName: 'match_rests', newData: {} })]))).toBe('rest');
    expect(operationCategory(operation([change({ tableName: 'grade_options', newData: {} })]))).toBe('grade');
    expect(operationCategory(operation([change({ tableName: 'memberships', newData: {} })]))).toBe('member');
    expect(
      operationCategory(
        operation([
          change({ tableName: 'organizations', action: 'UPDATE', oldData: { name: 'a' }, newData: { name: 'b' } }),
        ]),
      ),
    ).toBe('settings');
  });

  test('テンプレートの付け替えは区分', () => {
    const op = operation([
      change({
        tableName: 'organizations',
        action: 'UPDATE',
        oldData: { grade_template_id: T0 },
        newData: { grade_template_id: T1 },
      }),
    ]);
    expect(operationCategory(op)).toBe('grade');
  });
});

function item(overrides: Partial<RestoreItem>): RestoreItem {
  return {
    tableName: 'matches',
    recordId: crypto.randomUUID(),
    kind: 'update',
    status: 'ok',
    reason: null,
    current: null,
    target: null,
    ...overrides,
  };
}

describe('summarizeRestore', () => {
  test('対戦 2 件の削除は「対戦が 2 件消えます」', () => {
    const s = summarizeRestore(
      [
        item({ kind: 'delete', current: matchData() }),
        item({ kind: 'delete', current: matchData({ match_no: 4 }) }),
      ],
      NAMES,
      false,
    );
    expect(s.lines).toEqual([{ tone: 'change', text: '対戦が 2 件消えます' }]);
    expect(s.applicableCount).toBe(2);
  });

  test('対戦 1 件は名前で書く', () => {
    const s = summarizeRestore([item({ kind: 'delete', current: matchData() })], NAMES, false);
    expect(s.lines[0].text).toBe('2026/12/16 第3試合 山田 vs 佐藤 が消えます');
  });

  test('選手の級の変更は「山田さんの級が A級→B級 に戻ります」', () => {
    const s = summarizeRestore(
      [
        item({
          tableName: 'players',
          kind: 'update',
          current: { id: P1, name: '山田', rank: 'A', deleted_at: null },
          target: { id: P1, name: '山田', rank: 'B', deleted_at: null },
        }),
      ],
      NAMES,
      false,
    );
    expect(s.lines).toEqual([{ tone: 'change', text: '山田さんの級が A級→B級 に戻ります' }]);
  });

  test('選手の再作成は 1〜3 人なら名前，4 人以上なら件数', () => {
    const players = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        item({ tableName: 'players', kind: 'insert', target: { name: `選手${i + 1}` } }),
      );
    expect(summarizeRestore(players(2), NAMES, false).lines[0].text).toBe('選手1さん・選手2さんが戻ります');
    expect(summarizeRestore(players(4), NAMES, false).lines[0].text).toBe('選手 4 人が戻ります');
  });

  test('区分テンプレートの復元は「区分テンプレートが『かるた会用』に戻ります（区分 5 件を作り直し）」', () => {
    const items = [
      item({
        tableName: 'organizations',
        kind: 'update',
        current: { grade_template_id: T0 },
        target: { grade_template_id: T1 },
      }),
      item({ tableName: 'grade_templates', kind: 'insert', target: { id: T1, name: 'かるた会用' } }),
      ...Array.from({ length: 5 }, () => item({ tableName: 'grade_options', kind: 'insert', target: { label: 'x' } })),
    ];
    const s = summarizeRestore(items, NAMES, false);
    expect(s.lines[0]).toEqual({ tone: 'change', text: '区分テンプレートが『かるた会用』に戻ります（区分 5 件を作り直し）' });
  });

  test('競合は既定で戻さない旨を出し，戻す件数に含めない', () => {
    const items = [
      item({ kind: 'delete', current: matchData() }),
      item({ status: 'conflict', kind: 'delete', current: matchData() }),
      item({ status: 'conflict', kind: 'delete', current: matchData() }),
    ];
    const s = summarizeRestore(items, NAMES, false);
    expect(s.lines).toContainEqual({ tone: 'warn', text: '2 件は後から変更されているため戻しません' });
    expect(s.conflictCount).toBe(2);
    expect(s.applicableCount).toBe(1);
  });

  test('上書き（force）を選ぶと競合も戻す件数に含め，「戻しません」を出さない', () => {
    const items = [
      item({ kind: 'delete', current: matchData() }),
      item({ status: 'conflict', kind: 'delete', current: matchData() }),
    ];
    const s = summarizeRestore(items, NAMES, true);
    expect(s.lines.some((l) => l.text.includes('戻しません'))).toBe(false);
    expect(s.applicableCount).toBe(2);
    expect(s.lines[0].text).toBe('対戦が 2 件消えます');
  });

  test('戻せない行は警告とエラー件数に数える', () => {
    const s = summarizeRestore(
      [item({ tableName: 'match_rests', kind: 'insert', status: 'error', reason: 'unique_violation', target: {} })],
      NAMES,
      false,
    );
    expect(s.errorCount).toBe(1);
    expect(s.lines).toEqual([{ tone: 'warn', text: expect.stringMatching(/^1 件は.*戻せません$/) }]);
  });

  test('メンバーの変更・かるた会の名前や並び順は戻せない旨を要約に含める', () => {
    const s = summarizeRestore(
      [
        item({ tableName: 'memberships', status: 'excluded', reason: 'not_restorable_table' }),
        item({ tableName: 'organizations', status: 'excluded', reason: 'org_settings_not_restorable' }),
      ],
      NAMES,
      false,
    );
    expect(s.lines).toContainEqual({ tone: 'muted', text: 'メンバーの変更 1 件は戻せません' });
    expect(s.lines.some((l) => l.tone === 'muted' && l.text.includes('並び順'))).toBe(true);
    expect(s.applicableCount).toBe(0);
  });

  test('すでに元の状態・対象外の件数を補足に出す', () => {
    const s = summarizeRestore(
      [item({ status: 'noop' }), item({ status: 'noop' }), item({ status: 'forbidden' })],
      NAMES,
      false,
    );
    expect(s.lines).toEqual([
      { tone: 'muted', text: '2 件はすでに元の状態です' },
      { tone: 'muted', text: '1 件は対象外です' },
    ]);
  });
});

// Issue #207: 団体戦の操作の要約
describe('団体戦（team_matches）の要約', () => {
  const TEAM = { date: '2026-12-16', team1_name: '東京', team2_name: '大阪' };

  test('団体戦 1 件の作成はチーム名で書き，種類は対戦', () => {
    const op = operation([change({ tableName: 'team_matches', newData: TEAM })]);
    const text = summarizeOperation(op, NAMES);
    expect(text).toContain('東京 vs 大阪');
    expect(text).toContain('作成');
    expect(operationCategory(op)).toBe('match');
  });

  test('団体戦の解除（削除）を要約する', () => {
    const op = operation([change({ action: 'DELETE', tableName: 'team_matches', oldData: TEAM })]);
    const text = summarizeOperation(op, NAMES);
    expect(text).toMatch(/東京 vs 大阪 を解除$/);
    expect(text).not.toContain('削除');
  });

  test('団体戦の複数件の削除は「団体戦を n 件解除」', () => {
    const op = operation(
      Array.from({ length: 4 }, () => change({ action: 'DELETE', tableName: 'team_matches', oldData: TEAM })),
    );
    const text = summarizeOperation(op, NAMES);
    expect(text).toContain('団体戦を 4 件解除');
    expect(text).not.toContain('削除');
  });

  test('団体戦の件数が多いときは件数で書く', () => {
    const op = operation(
      Array.from({ length: 4 }, () => change({ tableName: 'team_matches', newData: TEAM })),
    );
    expect(summarizeOperation(op, NAMES)).toContain('団体戦を 4 件作成');
  });

  test('復元の要約に団体戦の作り直し・解除を含める', () => {
    const s = summarizeRestore(
      [item({ tableName: 'team_matches', kind: 'insert', target: TEAM }), item({ tableName: 'team_matches', kind: 'delete', current: { ...TEAM, team1_name: '京都' } })],
      NAMES,
      false,
    );
    const texts = s.lines.map((l) => l.text).join('\n');
    expect(texts).toContain('東京 vs 大阪');
    expect(texts).toContain('京都 vs 大阪');
    expect(s.applicableCount).toBe(2);
  });
});

/**
 * Issue #208: 出欠表（attendance_*）の変更の要約．
 * 仕様（SPEC_01「audit_logs」/ SPEC_02「変更履歴」）: 出欠表の登録・削除，取り込みや「選手として登録」で
 * 変わった候補と回答を記録する．記録・閲覧のみで復元しない（確認画面に「戻せない変更」と表示する）
 */
describe('出欠表（attendance_*）の要約', () => {
  const SHEET = { id: 's1', title: '12月練習日程' };
  function response(name: string, answers = [1, 2]) {
    return { id: crypto.randomUUID(), name, answers, player_id: null };
  }

  test('出欠の操作の種類は「出欠」', () => {
    for (const tableName of ['attendance_sheets', 'attendance_choices', 'attendance_responses']) {
      expect(operationCategory(operation([change({ tableName, newData: {} })]))).toBe('attendance');
    }
  });

  test('出欠表の登録（出欠表・候補・回答をまとめて作る）も種類は「出欠」', () => {
    const op = operation([
      change({ tableName: 'attendance_sheets', newData: SHEET }),
      change({ tableName: 'attendance_choices', newData: { label: '12/2(水)' } }),
      change({ tableName: 'attendance_responses', newData: response('山田太郎') }),
    ]);
    expect(operationCategory(op)).toBe('attendance');
  });

  test('選手の登録と同時の回答の照合し直しは「選手」の操作として扱う', () => {
    const op = operation([
      playerInsert('山田太郎'),
      change({
        tableName: 'attendance_responses',
        action: 'UPDATE',
        oldData: response('山田太郎'),
        newData: { ...response('山田太郎'), player_id: P1 },
      }),
    ]);
    expect(operationCategory(op)).toBe('player');
  });

  test('出欠表の登録・削除は出欠表の名前で書く', () => {
    const registered = summarizeOperation(operation([change({ tableName: 'attendance_sheets', newData: SHEET })]), NAMES);
    const deleted = summarizeOperation(
      operation([change({ tableName: 'attendance_sheets', action: 'DELETE', oldData: SHEET })]),
      NAMES,
    );
    expect(registered).toContain('12月練習日程');
    expect(registered).toMatch(/登録/);
    expect(deleted).toContain('12月練習日程');
    expect(deleted).toMatch(/削除/);
  });

  test('回答 1 人分は名前で，複数人分は人数で書く', () => {
    const one = summarizeOperation(
      operation([change({ tableName: 'attendance_responses', newData: response('山田太郎') })]),
      NAMES,
    );
    expect(one).toContain('山田太郎');

    const many = summarizeOperation(
      operation(
        ['山田太郎', '佐藤花子', '鈴木一郎', '高橋次郎'].map((n) =>
          change({
            tableName: 'attendance_responses',
            action: 'UPDATE',
            oldData: response(n, [1, 1]),
            newData: response(n, [3, 1]),
          }),
        ),
      ),
      NAMES,
    );
    expect(many).toMatch(/4 人/);
  });

  test('候補の変更は件数で書く', () => {
    const text = summarizeOperation(
      operation([
        change({ tableName: 'attendance_choices', newData: { label: '12/2(水) 18:00-19:30' } }),
        change({ tableName: 'attendance_choices', newData: { label: '12/2(水) 19:30-21:00' } }),
      ]),
      NAMES,
    );
    expect(text).toMatch(/2 件/);
    expect(text).not.toMatch(/attendance_/);
  });

  test('復元の確認画面: 出欠の変更は戻せない（対象外）と示し，戻す件数に数えない', () => {
    const s = summarizeRestore(
      [
        item({ tableName: 'attendance_responses', status: 'excluded', reason: 'not_restorable_table', current: response('山田太郎') }),
        item({ tableName: 'attendance_choices', status: 'excluded', reason: 'not_restorable_table' }),
        item({ tableName: 'attendance_sheets', status: 'excluded', reason: 'not_restorable_table', current: SHEET }),
      ],
      NAMES,
      false,
    );
    expect(s.applicableCount).toBe(0);
    const attendanceLine = s.lines.find((l) => l.text.includes('出欠'));
    expect(attendanceLine).toBeDefined();
    expect(attendanceLine?.tone).toBe('muted');
    expect(attendanceLine?.text).toMatch(/3 件/);
    expect(attendanceLine?.text).toMatch(/戻せません/);
  });

  test('復元の確認画面: 出欠と戻せる変更が混ざっていても，戻せる変更だけを数える', () => {
    const s = summarizeRestore(
      [
        item({ kind: 'delete', current: matchData() }),
        item({ tableName: 'attendance_responses', status: 'excluded', reason: 'not_restorable_table', current: response('山田太郎') }),
      ],
      NAMES,
      false,
    );
    expect(s.applicableCount).toBe(1);
    expect(s.lines.some((l) => l.tone === 'change')).toBe(true);
    expect(s.lines.some((l) => l.tone === 'muted' && l.text.includes('出欠'))).toBe(true);
  });
});

/**
 * Issue #274: アプリの出欠表の回答（回答用 URL）は「出欠を回答」と書き，調整さんの取り込みと書き分ける．
 * 仕様（SPEC_01「アプリの出欠表」）: 回答用 URL からの回答は操作者無し（「システム」）で
 * 「（名前） の出欠を回答」と出る（回答者 ID の app: で調整さんの取り込みと書き分ける）
 */
describe('アプリの出欠表の回答の要約（Issue #274）', () => {
  function appResponse(name: string) {
    return { id: crypto.randomUUID(), name, answers: [1, 2], player_id: null, source_member_id: `app:${crypto.randomUUID()}` };
  }
  function chouseisanResponse(name: string) {
    return { id: crypto.randomUUID(), name, answers: [1, 2], player_id: null, source_member_id: '12345678' };
  }

  test('回答用 URL からの回答 1 人分は「（名前） の出欠を回答」', () => {
    const text = summarizeOperation(
      operation([change({ tableName: 'attendance_responses', newData: appResponse('山田太郎') })], {
        userId: null,
        actorType: 'system',
      }),
      NAMES,
    );
    expect(text).toBe('山田太郎 の出欠を回答');
    expect(text).not.toMatch(/取り込み/);
  });

  test('調整さんの回答 1 人分は従来どおり「取り込み」', () => {
    const text = summarizeOperation(
      operation([change({ tableName: 'attendance_responses', newData: chouseisanResponse('山田太郎') })]),
      NAMES,
    );
    expect(text).toContain('山田太郎');
    expect(text).toMatch(/取り込み/);
    expect(text).not.toMatch(/回答$/);
  });

  test('回答者 ID が無い（古い記録）回答は取り込みとして書く', () => {
    const text = summarizeOperation(
      operation([change({ tableName: 'attendance_responses', newData: { name: '山田太郎', answers: [1] } })]),
      NAMES,
    );
    expect(text).toMatch(/取り込み/);
  });

  test('「app:」を含むが先頭でない回答者 ID は取り込みとして書く', () => {
    const text = summarizeOperation(
      operation([
        change({ tableName: 'attendance_responses', newData: { ...chouseisanResponse('山田太郎'), source_member_id: 'x-app:1' } }),
      ]),
      NAMES,
    );
    expect(text).toMatch(/取り込み/);
  });

  test('アプリの回答の更新は「出欠を更新」（回答者 ID の接頭辞を出さない）', () => {
    const before = appResponse('山田太郎');
    const text = summarizeOperation(
      operation([
        change({
          tableName: 'attendance_responses',
          action: 'UPDATE',
          oldData: before,
          newData: { ...before, answers: [3, 3] },
        }),
      ]),
      NAMES,
    );
    expect(text).toContain('山田太郎');
    expect(text).toMatch(/更新/);
    expect(text).not.toMatch(/app:/);
  });

  test('復元の確認画面: 出欠の戻せない理由は，アプリの出欠表は出欠表の画面で直すよう案内する', () => {
    const s = summarizeRestore(
      [item({ tableName: 'attendance_responses', status: 'excluded', reason: 'not_restorable_table', current: appResponse('山田太郎') })],
      NAMES,
      false,
    );
    const line = s.lines.find((l) => l.text.includes('出欠'));
    expect(line?.tone).toBe('muted');
    expect(line?.text).toMatch(/1 件/);
    expect(line?.text).toMatch(/戻せません/);
    expect(line?.text).toMatch(/アプリの出欠表/);
    expect(line?.text).toMatch(/調整さん/);
    // 「調整さんから取り込んだ内容」だけに限った言い方をしない（アプリの出欠表の回答も戻せないため）
    expect(line?.text).not.toMatch(/調整さんから取り込んだ内容/);
  });
});

describe('summarizeOperation: 種類ごとの文（特性化テスト）', () => {
  const rest = (overrides: Record<string, unknown> = {}) => ({
    date: '2026-12-16',
    match_no: 3,
    player_id: P1,
    ...overrides,
  });
  const twice = (overrides: Partial<AuditChange>) => [change(overrides), change(overrides)];

  test.each<[string, () => AuditOperation, string]>([
    [
      'テンプレートを外す',
      () =>
        operation([
          change({
            tableName: 'organizations',
            action: 'UPDATE',
            oldData: { grade_template_id: T0 },
            newData: { grade_template_id: null },
          }),
        ]),
      '区分テンプレートを「なし」に変更',
    ],
    [
      '選手の完全削除',
      () =>
        operation([change({ tableName: 'players', action: 'DELETE', oldData: { name: '山田' } })]),
      '山田さんを完全に削除',
    ],
    [
      '選手の編集（複数人）',
      () =>
        operation(
          twice({
            tableName: 'players',
            action: 'UPDATE',
            oldData: { name: '山田', rank: 'B' },
            newData: { name: '山田', rank: 'A' },
          }),
        ),
      '選手 2 人の情報を変更',
    ],
    [
      '選手の編集（1 人・複数項目）',
      () =>
        operation([
          change({
            tableName: 'players',
            action: 'UPDATE',
            oldData: { name: '山田', rank: 'B', furigana: 'やまだ' },
            newData: { name: '山田', rank: 'A', furigana: 'やまだ２' },
          }),
        ]),
      '山田さんの情報（級・furigana）を変更',
    ],
    [
      '選手の編集（changes が一部だけなら changeCount で数える）',
      () =>
        operation(
          [
            change({
              tableName: 'players',
              action: 'UPDATE',
              oldData: { name: '山田', rank: 'B' },
              newData: { name: '山田', rank: 'A' },
            }),
          ],
          { changeCount: 3 },
        ),
      '選手 3 人の情報を変更',
    ],
    [
      '対戦の作成（1 件）',
      () => operation([change({ newData: matchData() })]),
      '2026/12/16 第3試合 山田 vs 佐藤 を作成',
    ],
    ['対戦の作成（データ無し）', () => operation([change({})]), '対戦 を作成'],
    [
      '対戦結果の記録（複数件）',
      () =>
        operation(
          twice({
            action: 'UPDATE',
            oldData: matchData(),
            newData: matchData({ winner_id: P1, card_diff: 2 }),
          }),
        ),
      '対戦結果を 2 件記録',
    ],
    [
      '対戦結果の修正（複数件）',
      () =>
        operation(
          twice({
            action: 'UPDATE',
            oldData: matchData({ winner_id: P1, card_diff: 2 }),
            newData: matchData({ winner_id: P1, card_diff: 5 }),
          }),
        ),
      '対戦結果を 2 件修正',
    ],
    [
      '対戦の変更（1 件）',
      () =>
        operation([
          change({ action: 'UPDATE', oldData: matchData(), newData: matchData({ match_no: 4 }) }),
        ]),
      '2026/12/16 第4試合 山田 vs 佐藤 を変更',
    ],
    [
      '対戦の変更（複数件）',
      () =>
        operation(
          twice({ action: 'UPDATE', oldData: matchData(), newData: matchData({ match_no: 4 }) }),
        ),
      '対戦を 2 件変更',
    ],
    [
      '対戦の削除（複数件）',
      () => operation(twice({ action: 'DELETE', oldData: matchData() })),
      '対戦を 2 件削除',
    ],
    [
      '団体戦の作成（複数件）',
      () =>
        operation(
          twice({ tableName: 'team_matches', newData: { team1_name: 'A', team2_name: 'B' } }),
        ),
      '団体戦を 2 件作成',
    ],
    [
      '団体戦の変更（1 件）',
      () =>
        operation([
          change({
            tableName: 'team_matches',
            action: 'UPDATE',
            oldData: { team1_name: 'A', team2_name: 'B' },
            newData: { team1_name: 'A', team2_name: 'C' },
          }),
        ]),
      '（不明） 団体戦 A vs C を変更',
    ],
    [
      '団体戦の変更（複数件）',
      () =>
        operation(
          twice({
            tableName: 'team_matches',
            action: 'UPDATE',
            newData: { team1_name: 'A', team2_name: 'C' },
          }),
        ),
      '団体戦を 2 件変更',
    ],
    [
      '休みの設定（1 件）',
      () => operation([change({ tableName: 'match_rests', newData: rest() })]),
      '2026/12/16 第3試合 の休みに 山田 を設定',
    ],
    [
      '休みの設定（複数件）',
      () => operation(twice({ tableName: 'match_rests', newData: rest() })),
      '休みを 2 件設定',
    ],
    [
      '休みの変更（複数件）',
      () =>
        operation(
          twice({
            tableName: 'match_rests',
            action: 'UPDATE',
            oldData: rest(),
            newData: rest({ player_id: P2 }),
          }),
        ),
      '休みを 2 件変更',
    ],
    [
      '休みの解除（1 件）',
      () => operation([change({ tableName: 'match_rests', action: 'DELETE', oldData: rest() })]),
      '2026/12/16 第3試合 の休みを解除',
    ],
    [
      '休みの解除（複数件）',
      () => operation(twice({ tableName: 'match_rests', action: 'DELETE', oldData: rest() })),
      '休みを 2 件解除',
    ],
    [
      '区分の追加（1 件）',
      () => operation([change({ tableName: 'grade_options', newData: { label: '一般' } })]),
      '区分「一般」を追加',
    ],
    [
      '区分の追加（複数件）',
      () => operation(twice({ tableName: 'grade_options', newData: { label: '一般' } })),
      '区分を 2 件追加',
    ],
    [
      '区分の変更（1 件）',
      () =>
        operation([
          change({
            tableName: 'grade_options',
            action: 'UPDATE',
            oldData: { label: '一般' },
            newData: { label: '社会人' },
          }),
        ]),
      '区分「社会人」を変更',
    ],
    [
      '区分の変更（複数件）',
      () =>
        operation(
          twice({ tableName: 'grade_options', action: 'UPDATE', newData: { label: '一般' } }),
        ),
      '区分を 2 件変更（並べ替え等）',
    ],
    [
      '区分の削除（1 件）',
      () =>
        operation([
          change({ tableName: 'grade_options', action: 'DELETE', oldData: { label: '一般' } }),
        ]),
      '区分「一般」を削除',
    ],
    [
      '区分の削除（複数件）',
      () =>
        operation(
          twice({ tableName: 'grade_options', action: 'DELETE', oldData: { label: '一般' } }),
        ),
      '区分を 2 件削除',
    ],
    [
      '区分テンプレートの作成',
      () => operation([change({ tableName: 'grade_templates', newData: { name: '標準' } })]),
      '区分テンプレート「標準」を作成',
    ],
    [
      '区分テンプレートの作成（名前無し）',
      () => operation([change({ tableName: 'grade_templates', newData: {} })]),
      '区分テンプレート「（不明）」を作成',
    ],
    [
      '区分テンプレートの削除',
      () =>
        operation([
          change({ tableName: 'grade_templates', action: 'DELETE', oldData: { name: '標準' } }),
        ]),
      '区分テンプレート「標準」を削除',
    ],
    [
      '出欠表の名前の変更',
      () =>
        operation([
          change({
            tableName: 'attendance_sheets',
            action: 'UPDATE',
            oldData: { title: '12月' },
            newData: { title: '1月' },
          }),
        ]),
      '出欠表の名前を「12月」→「1月」に変更',
    ],
    [
      '出欠表の候補の更新（取り込み元が不明）',
      () => operation(twice({ tableName: 'attendance_choices', action: 'UPDATE', newData: {} })),
      '出欠表の候補を 2 件変更',
    ],
    [
      '出欠表の候補の削除',
      () => operation(twice({ tableName: 'attendance_choices', action: 'DELETE', oldData: {} })),
      '出欠表の候補を 2 件削除',
    ],
    [
      '出欠の回答の更新（複数人）',
      () =>
        operation(
          twice({ tableName: 'attendance_responses', action: 'UPDATE', newData: { name: '山田' } }),
        ),
      '出欠の回答を 2 人分更新',
    ],
    [
      '出欠の回答の削除（1 人）',
      () =>
        operation([
          change({
            tableName: 'attendance_responses',
            action: 'DELETE',
            oldData: { name: '山田' },
          }),
        ]),
      '山田 の出欠を削除',
    ],
    [
      '出欠の回答の削除（複数人）',
      () =>
        operation(
          twice({ tableName: 'attendance_responses', action: 'DELETE', oldData: { name: '山田' } }),
        ),
      '出欠の回答を 2 人分削除',
    ],
    [
      'メンバーの追加',
      () =>
        operation([change({ tableName: 'memberships', newData: { user_id: U1, role: 'viewer' } })]),
      '山田太郎 をメンバーに追加',
    ],
    [
      'メンバーの権限の変更',
      () =>
        operation([
          change({
            tableName: 'memberships',
            action: 'UPDATE',
            oldData: { user_id: U1, role: 'viewer' },
            newData: { user_id: U1, role: 'editor' },
          }),
        ]),
      '山田太郎 の権限を 閲覧メンバー→編集メンバー に変更',
    ],
    [
      'メンバーから外す',
      () =>
        operation([
          change({
            tableName: 'memberships',
            action: 'DELETE',
            oldData: { user_id: U1, role: 'viewer' },
          }),
        ]),
      '山田太郎 をメンバーから外す',
    ],
    [
      'かるた会の設定（並び順以外）の変更',
      () =>
        operation([
          change({
            tableName: 'organizations',
            action: 'UPDATE',
            oldData: { name: '会' },
            newData: { name: '新しい会' },
          }),
        ]),
      'かるた会の設定（かるた会名）を変更',
    ],
    [
      '未知のテーブルは件数だけ',
      () => operation(twice({ tableName: 'unknown_table', action: 'UPDATE', newData: {} })),
      '2 件を変更',
    ],
    ['changes が空なら changeCount で書く', () => operation([], { changeCount: 5 }), '5 件の変更'],
    [
      '種類が複数なら changes が一部でも各種類の件数で書く',
      () =>
        operation(
          [
            change({ newData: matchData() }),
            change({ newData: matchData() }),
            change({ action: 'DELETE', oldData: matchData() }),
          ],
          { changeCount: 10 },
        ),
      '対戦を 2 件作成、2026/12/16 第3試合 山田 vs 佐藤 を削除',
    ],
  ])('%s', (_label, build, expected) => {
    expect(summarizeOperation(build(), NAMES)).toBe(expected);
  });
});

describe('summarizeOperation: メンバーの選手の設定（Issue #253）', () => {
  test.each([
    ['設定', { player_id: null }, { player_id: P1 }, '選手を （なし）→山田'],
    ['変更', { player_id: P1 }, { player_id: P2 }, '選手を 山田→佐藤'],
    ['解除', { player_id: P1 }, { player_id: null }, '選手を 山田→（なし）'],
    [
      '権限と同時の変更',
      { role: 'viewer', player_id: null },
      { role: 'editor', player_id: P1 },
      '権限を 閲覧メンバー→編集メンバー、選手を （なし）→山田',
    ],
  ])('%s: 変わった項目だけを書く', (_label, before, after, text) => {
    const op = operation([
      change({
        tableName: 'memberships',
        action: 'UPDATE',
        oldData: { user_id: U1, role: 'viewer', ...before },
        newData: { user_id: U1, role: 'viewer', ...after },
      }),
    ]);
    expect(summarizeOperation(op, NAMES)).toBe(`山田太郎 の${text} に変更`);
  });
});

/**
 * Issue #300: 候補の変更は，アプリの出欠表なら「追加・変更・削除」，調整さんなら「取り込み・更新・削除」と書く．
 * 見分ける順: 同じ操作の出欠表の source → names.attendanceSheetSources → 同じ操作の同じ出欠表の回答者 ID．
 * 分からなければ取り込みと断定しない
 */
describe('出欠表の候補の要約（取り込み元の書き分け）', () => {
  const SHEET = 'dddddddd-1111-4111-8111-111111111111';
  const OTHER = 'dddddddd-2222-4222-8222-222222222222';
  const ADDED = '出欠表の候補を 1 件追加';
  const IMPORTED = '出欠表の候補を 1 件取り込み';

  function choice(action: AuditChange['action'], sheetId = SHEET): AuditChange {
    const data = { sheet_id: sheetId, label: '12/2(水)' };
    return change({
      tableName: 'attendance_choices',
      action,
      oldData: action === 'INSERT' ? null : data,
      newData: action === 'DELETE' ? null : data,
    });
  }
  function sheetChange(data: Record<string, unknown>, recordId = SHEET): AuditChange {
    return change({ tableName: 'attendance_sheets', recordId, newData: { id: recordId, title: '12月', ...data } });
  }
  function answer(memberId: string, sheetId = SHEET): AuditChange {
    return change({
      tableName: 'attendance_responses',
      newData: { sheet_id: sheetId, name: '山田', source_member_id: memberId },
    });
  }
  function summarize(changes: AuditChange[], attendanceSheetSources?: Record<string, string>): string {
    return summarizeOperation(operation(changes), { ...NAMES, attendanceSheetSources });
  }

  test.each([
    ['app', 'INSERT', '追加'],
    ['app', 'UPDATE', '変更'],
    ['app', 'DELETE', '削除'],
    ['chouseisan', 'INSERT', '取り込み'],
    ['chouseisan', 'UPDATE', '更新'],
    ['chouseisan', 'DELETE', '削除'],
  ] as const)('%s の候補の %s は「2 件%s」', (source, action, verb) => {
    expect(summarize([choice(action), choice(action)], { [SHEET]: source })).toBe(`出欠表の候補を 2 件${verb}`);
  });

  test('手がかりが無ければ取り込みと断定しない', () => {
    expect(summarize([choice('INSERT')])).toBe(ADDED);
    expect(summarize([choice('INSERT')], { [OTHER]: 'chouseisan' })).toBe(ADDED);
  });

  test('同じ操作の出欠表の source を，API が引いた取り込み元・回答者 ID より優先する', () => {
    const app = summarize([sheetChange({ source: 'app' }), choice('INSERT'), answer('123')], { [SHEET]: 'chouseisan' });
    expect(app).toContain(ADDED);
    const chouseisan = summarize([sheetChange({ source: 'chouseisan' }), choice('INSERT'), answer('app:1')], {
      [SHEET]: 'app',
    });
    expect(chouseisan).toContain(IMPORTED);
  });

  test('source の無い出欠表の行（列を足す前の記録）は調整さんとして書く', () => {
    expect(summarize([sheetChange({}), choice('INSERT')])).toContain(IMPORTED);
  });

  test('API が引いた取り込み元を回答者 ID より優先する', () => {
    expect(summarize([choice('INSERT'), answer('123')], { [SHEET]: 'app' })).toContain(ADDED);
    expect(summarize([choice('INSERT'), answer('app:1')], { [SHEET]: 'chouseisan' })).toContain(IMPORTED);
  });

  test('取り込み元を引けなければ，同じ出欠表の回答者 ID で見分ける', () => {
    expect(summarize([choice('INSERT'), answer('123')])).toContain(IMPORTED);
    expect(summarize([choice('INSERT'), answer('app:1')])).toContain(ADDED);
  });

  test('別の出欠表の行・回答は手がかりにしない', () => {
    expect(summarize([choice('INSERT'), answer('123', OTHER)])).toContain(ADDED);
    expect(summarize([choice('INSERT'), sheetChange({ source: 'chouseisan' }, OTHER)])).toContain(ADDED);
  });

  test('調整さんとアプリの候補が同じ操作にあれば分けて数える', () => {
    const text = summarize([choice('INSERT'), choice('INSERT', OTHER)], { [SHEET]: 'chouseisan', [OTHER]: 'app' });
    expect(text).toContain(IMPORTED);
    expect(text).toContain(ADDED);
  });
});

describe('summarizeRestore: 種類ごとの文と行の順序（特性化テスト）', () => {
  const TEAM = { date: '2026-12-16', team1_name: '東京', team2_name: '大阪' };
  const REST = { date: '2026-12-16', match_no: 3, player_id: P1 };
  const twice = (overrides: Partial<RestoreItem>) => [item(overrides), item(overrides)];
  const templateChange = (target: string | null) =>
    item({ tableName: 'organizations', current: { grade_template_id: T0 }, target: { grade_template_id: target } });
  const texts = (items: RestoreItem[], force = false) =>
    summarizeRestore(items, NAMES, force).lines.map((l) => l.text);

  test('すべての種類が混ざったとき，区分→選手→対戦・休み→戻せないものの順に並ぶ', () => {
    const player = (name: string, deletedAt: string | null = null) => ({ name, rank: 'A', deleted_at: deletedAt });
    const DELETED = '2026-12-16T00:00:00Z';
    // 並び順が入力の順ではなく種類で決まることを確かめるため，表示と逆の順に渡す
    const items = [
      item({ status: 'forbidden' }),
      item({ status: 'noop' }),
      item({ tableName: 'organizations', status: 'excluded', reason: 'org_settings_not_restorable' }),
      item({ tableName: 'attendance_sheets', status: 'excluded' }),
      item({ tableName: 'memberships', status: 'excluded' }),
      item({ status: 'error', reason: 'unique_violation' }),
      item({ status: 'conflict' }),
      item({ tableName: 'match_rests', kind: 'update', target: REST }),
      item({ tableName: 'match_rests', kind: 'delete', current: REST }),
      item({ tableName: 'match_rests', kind: 'insert', target: REST }),
      item({ tableName: 'team_matches', kind: 'update', target: TEAM }),
      item({ tableName: 'team_matches', kind: 'delete', current: TEAM }),
      item({ tableName: 'team_matches', kind: 'insert', target: TEAM }),
      item({ kind: 'update', target: matchData() }),
      item({ kind: 'delete', current: matchData() }),
      item({ kind: 'insert', target: matchData() }),
      item({ tableName: 'players', current: player('編集'), target: { ...player('編集'), rank: 'B' } }),
      item({ tableName: 'players', current: player('再削除'), target: player('再削除', DELETED) }),
      item({ tableName: 'players', current: player('復活', DELETED), target: player('復活') }),
      item({ tableName: 'players', kind: 'delete', current: player('削除') }),
      item({ tableName: 'players', kind: 'insert', target: player('追加') }),
      item({ tableName: 'grade_options', kind: 'update' }),
      item({ tableName: 'grade_options', kind: 'delete' }),
      item({ tableName: 'grade_options', kind: 'insert' }),
      item({ tableName: 'grade_templates', kind: 'insert' }),
      templateChange(T1),
    ];

    const s = summarizeRestore(items, NAMES, false);

    expect(s.lines.map((l) => `${l.tone}: ${l.text}`)).toMatchInlineSnapshot(`
      [
        "change: 区分テンプレートが『かるた会用』に戻ります（区分 1 件を作り直し、区分 1 件を削除）",
        "change: 区分 1 件の名前・並びが戻ります",
        "change: 追加さんが戻ります",
        "change: 削除さんが消えます",
        "change: 復活さんの削除が取り消されます",
        "change: 再削除さんが削除済みに戻ります",
        "change: 編集さんの級が A級→B級 に戻ります",
        "change: 2026/12/16 第3試合 山田 vs 佐藤 が戻ります",
        "change: 2026/12/16 第3試合 山田 vs 佐藤 が消えます",
        "change: 2026/12/16 第3試合 山田 vs 佐藤 の結果などが元に戻ります",
        "change: 2026/12/16 団体戦 東京 vs 大阪 が戻ります",
        "change: 2026/12/16 団体戦 東京 vs 大阪 が解除されます",
        "change: 2026/12/16 団体戦 東京 vs 大阪 のチーム名が戻ります",
        "change: 2026/12/16 第3試合 の休みが戻ります",
        "change: 2026/12/16 第3試合 の休みが解除されます",
        "change: 2026/12/16 第3試合 の休みの選手が戻ります",
        "warn: 1 件は後から変更されているため戻しません",
        "warn: 1 件は同じ枠に別のデータがあるため戻せません",
        "muted: メンバーの変更 1 件は戻せません",
        "muted: 出欠の変更 1 件は戻せません（調整さんの出欠表は取り込み直し、アプリの出欠表は出欠表の画面で直してください）",
        "muted: 並び順などのかるた会の設定は今のまま残ります",
        "muted: 1 件はすでに元の状態です",
        "muted: 1 件は対象外です",
      ]
    `);
    expect(s).toMatchObject({ conflictCount: 1, errorCount: 1, applicableCount: 19 });
  });

  test('対戦・団体戦・休みが複数件なら件数で書く', () => {
    const kinds = ['insert', 'delete', 'update'] as const;
    const items = ['matches', 'team_matches', 'match_rests'].flatMap((tableName) =>
      kinds.flatMap((kind) => twice({ tableName, kind })),
    );
    expect(texts(items)).toMatchInlineSnapshot(`
      [
        "対戦が 2 件戻ります",
        "対戦が 2 件消えます",
        "対戦 2 件の結果などが元に戻ります",
        "団体戦が 2 件戻ります",
        "団体戦が 2 件解除されます",
        "団体戦 2 件のチーム名が戻ります",
        "休みの設定が 2 件戻ります",
        "休みの設定が 2 件消えます",
        "休みの設定が 2 件変わります",
      ]
    `);
  });

  test('テンプレートを外した状態に戻るときは「なし」と書き，区分の変更が無ければ括弧を付けない', () => {
    expect(texts([templateChange(null)])).toEqual(['区分テンプレートが「なし」に戻ります']);
  });

  test('会の参照が変わらず区分だけ増減するときは，区分を主語にする', () => {
    const inserts = twice({ tableName: 'grade_options', kind: 'insert' });
    const deleted = item({ tableName: 'grade_options', kind: 'delete' });
    expect(texts([...inserts, deleted])).toEqual(['区分 2 件を作り直し、区分 1 件を削除します']);
    expect(texts([deleted])).toEqual(['区分 1 件を削除します']);
  });

  describe('grade_templates の行', () => {
    const templates = twice({ tableName: 'grade_templates', kind: 'insert' });

    test('ほかに戻るものが無いときだけ出す', () => {
      expect(texts(templates)).toEqual(['区分テンプレート 2 件が戻ります']);
      expect(texts([...templates, item({ kind: 'delete', current: matchData() })])).toEqual([
        '2026/12/16 第3試合 山田 vs 佐藤 が消えます',
      ]);
    });

    test('戻せないものがあっても出し，その前に並べる', () => {
      expect(texts([item({ status: 'noop' }), item({ status: 'conflict' }), ...templates])).toEqual([
        '区分テンプレート 2 件が戻ります',
        '1 件は後から変更されているため戻しません',
        '1 件はすでに元の状態です',
      ]);
    });

    test('戻さない競合なら出さない．上書きするなら出す', () => {
      const conflict = [item({ tableName: 'grade_templates', kind: 'insert', status: 'conflict' })];
      expect(texts(conflict)).toEqual(['1 件は後から変更されているため戻しません']);
      expect(texts(conflict, true)).toEqual(['区分テンプレート 1 件が戻ります']);
    });
  });

  test('選手の編集は 3 人まで 1 人ずつ，4 人以上なら件数で書く', () => {
    const edits = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        item({
          tableName: 'players',
          current: { name: `選手${i + 1}`, rank: 'A', furigana: 'あ' },
          target: { name: `選手${i + 1}`, rank: 'B', furigana: i === 0 ? 'い' : 'あ' },
        }),
      );
    expect(texts(edits(3))).toEqual([
      '選手1さんの情報（級・furigana）が戻ります',
      '選手2さんの級が A級→B級 に戻ります',
      '選手3さんの級が A級→B級 に戻ります',
    ]);
    expect(texts(edits(4))).toEqual(['選手 4 人の情報（級・区分など）が戻ります']);
  });

  test('戻せない行は理由ごとに，最初に出た順で数える', () => {
    const errors = ['foreign_key_violation', null, 'unique_violation', 'foreign_key_violation', 'failed'];
    expect(texts(errors.map((reason) => item({ status: 'error', reason })))).toEqual([
      '2 件は参照している選手・区分が無い、または他のデータから使われているため戻せません',
      '2 件は戻せません',
      '1 件は同じ枠に別のデータがあるため戻せません',
    ]);
  });

  test('テンプレートだけを戻し，ほかの設定を残すときは両方の行を出す', () => {
    expect(texts([{ ...templateChange(T1), reason: 'org_other_settings_kept' }])).toEqual([
      '区分テンプレートが『かるた会用』に戻ります',
      '並び順などのかるた会の設定は今のまま残ります',
    ]);
  });
});

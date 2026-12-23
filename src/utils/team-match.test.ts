// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { TEAM_NAME_MAX_LENGTH } from '@/constants/team-match';

import { calculateTeamMatchOutcome, describeTeamMatchOutcome, isIndividualPair, normalizeTeamName } from './team-match';

const A = 'player-a';
const B = 'player-b';

function pair(winner: 'p1' | 'p2' | null | string) {
  let winnerId: string | null;
  if (winner === 'p1') winnerId = A;
  else if (winner === 'p2') winnerId = B;
  else winnerId = winner;
  return { player1_id: A, player2_id: B, winner_id: winnerId };
}

describe('normalizeTeamName', () => {
  test('前後の空白を除いた名前を返す', () => {
    expect(normalizeTeamName('  東京  ')).toBe('東京');
  });

  test('上限ちょうど（50 文字）は受け付ける', () => {
    const name = 'あ'.repeat(TEAM_NAME_MAX_LENGTH);
    expect(TEAM_NAME_MAX_LENGTH).toBe(50);
    expect(normalizeTeamName(name)).toBe(name);
  });

  test('上限を超える（51 文字）と null', () => {
    expect(normalizeTeamName('あ'.repeat(TEAM_NAME_MAX_LENGTH + 1))).toBeNull();
  });

  test('空白を除いて上限以内なら受け付ける', () => {
    const name = 'あ'.repeat(TEAM_NAME_MAX_LENGTH);
    expect(normalizeTeamName(`  ${name}  `)).toBe(name);
  });

  test.each([[''], ['   '], [null], [undefined], [123], [{}]])('不正な値（%s）は null', (value) => {
    expect(normalizeTeamName(value)).toBeNull();
  });
});

describe('calculateTeamMatchOutcome', () => {
  test('チーム A（player1 側）の勝ち数が多ければ team1 の勝ち', () => {
    expect(calculateTeamMatchOutcome([pair('p1'), pair('p1'), pair('p2')])).toEqual({
      team1Wins: 2,
      team2Wins: 1,
      unrecorded: 0,
      result: 'team1',
    });
  });

  test('チーム B（player2 側）の勝ち数が多ければ team2 の勝ち', () => {
    expect(calculateTeamMatchOutcome([pair('p2'), pair('p2'), pair('p1')]).result).toBe('team2');
  });

  test('勝ち数が同じなら引き分け', () => {
    expect(calculateTeamMatchOutcome([pair('p1'), pair('p2')]).result).toBe('draw');
  });

  test('未記録のペアがあれば，勝ち数に差があっても未決着', () => {
    const outcome = calculateTeamMatchOutcome([pair('p1'), pair('p1'), pair(null)]);
    expect(outcome).toEqual({ team1Wins: 2, team2Wins: 0, unrecorded: 1, result: 'undecided' });
  });

  test('1 組だけの団体戦でも集計できる', () => {
    expect(calculateTeamMatchOutcome([pair('p2')]).result).toBe('team2');
  });

  test('ペアごとの選手が違っても player1 側をチーム A として数える', () => {
    const outcome = calculateTeamMatchOutcome([
      { player1_id: 'x1', player2_id: 'y1', winner_id: 'x1' },
      { player1_id: 'x2', player2_id: 'y2', winner_id: 'y2' },
      { player1_id: 'x3', player2_id: 'y3', winner_id: 'x3' },
    ]);
    expect(outcome).toMatchObject({ team1Wins: 2, team2Wins: 1, result: 'team1' });
  });
});

describe('describeTeamMatchOutcome', () => {
  test('チーム A の勝ち', () => {
    const text = describeTeamMatchOutcome(
      calculateTeamMatchOutcome([pair('p1'), pair('p1'), pair('p1'), pair('p2'), pair('p2')]),
      '東京',
      '大阪',
    );
    expect(text).toBe('3勝2敗で東京の勝ち');
  });

  test('チーム B の勝ち', () => {
    const text = describeTeamMatchOutcome(calculateTeamMatchOutcome([pair('p2')]), '東京', '大阪');
    expect(text).toContain('大阪の勝ち');
  });

  test('引き分け', () => {
    const text = describeTeamMatchOutcome(calculateTeamMatchOutcome([pair('p1'), pair('p2')]), '東京', '大阪');
    expect(text).toContain('引き分け');
  });

  test('未決着では未記録の組数を示し，勝ったチームを出さない', () => {
    const text = describeTeamMatchOutcome(calculateTeamMatchOutcome([pair('p1'), pair(null)]), '東京', '大阪');
    expect(text).toContain('未決着');
    expect(text).toContain('1組');
    expect(text).not.toContain('の勝ち');
  });
});

describe('isIndividualPair', () => {
  const teamIds = new Set(['t1', 't2']);

  test('団体戦の ID が無い（null・undefined・空文字）ペアは個人戦', () => {
    expect(isIndividualPair(null, teamIds)).toBe(true);
    expect(isIndividualPair(undefined, teamIds)).toBe(true);
    expect(isIndividualPair('', teamIds)).toBe(true);
  });

  test('今の団体戦に入っているペアは個人戦ではない', () => {
    expect(isIndividualPair('t1', teamIds)).toBe(false);
  });

  test('今の一覧に無い団体戦の ID を持つペアは個人戦として扱う', () => {
    expect(isIndividualPair('gone', teamIds)).toBe(true);
    expect(isIndividualPair('t1', new Set())).toBe(true);
  });
});

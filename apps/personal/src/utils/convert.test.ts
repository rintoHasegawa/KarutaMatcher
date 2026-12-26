import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import { isOwnMatch, toMatchRecord } from '@personal/utils/convert';

const NO_TEAMS = new Map<string, { team1_name: string; team2_name: string }>();

describe('isOwnMatch', () => {
  test.each([
    ['player1 側', 'player-1', true],
    ['player2 側', 'player-2', true],
    ['出ていない', 'player-3', false],
  ])('%s', (_, playerId, expected) => {
    expect(isOwnMatch(createMatch(), playerId)).toBe(expected);
  });
});

describe('toMatchRecord', () => {
  const match = createMatch({
    id: 'm1',
    org_id: 'club-1',
    date: '2026-04-01',
    match_no: 3,
    player1_id: 'alice',
    player2_id: 'bob',
    player1_rank: 'A',
    player2_rank: 'D',
    winner_id: 'alice',
    card_diff: 7,
    note: '備考',
  });

  test('自分が player1 側なら，級と相手をそのままの向きで読む', () => {
    expect(toMatchRecord(match, 'alice', NO_TEAMS)).toEqual({
      id: 'm1',
      clubId: 'club-1',
      date: '2026-04-01',
      matchNo: 3,
      result: 'win',
      cardDiff: 7,
      myRank: 'A',
      opponentId: 'bob',
      opponentRank: 'D',
      teamMatchLabel: null,
      note: '備考',
    });
  });

  test('自分が player2 側なら，勝敗・級・相手を入れ替えて読む', () => {
    expect(toMatchRecord(match, 'bob', NO_TEAMS)).toMatchObject({
      result: 'loss',
      cardDiff: 7,
      myRank: 'D',
      opponentId: 'alice',
      opponentRank: 'A',
    });
  });

  test('player2 側で勝った対戦は勝ちになる', () => {
    expect(toMatchRecord({ ...match, winner_id: 'bob' }, 'bob', NO_TEAMS).result).toBe('win');
  });

  test.each(['alice', 'bob'])('勝者が無ければ，どちら側（%s）でも未記録になる', (playerId) => {
    const unrecorded = { ...match, winner_id: null, card_diff: null };
    expect(toMatchRecord(unrecorded, playerId, NO_TEAMS)).toMatchObject({
      result: 'unrecorded',
      cardDiff: null,
    });
  });

  test('団体戦は「チーム名 vs チーム名」を付ける', () => {
    const teams = new Map([['t1', { team1_name: '紅', team2_name: '白' }]]);
    expect(toMatchRecord({ ...match, team_match_id: 't1' }, 'bob', teams).teamMatchLabel).toBe(
      '紅 vs 白',
    );
  });
});

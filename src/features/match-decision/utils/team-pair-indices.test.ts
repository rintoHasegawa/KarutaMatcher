import { describe, expect, test } from 'vitest';

import { individualPairIndices, teamGroupPairIndices } from './team-pair-indices';
import type { MatchPair, MatchPlayer } from './types';

const player = (id: string): MatchPlayer => ({
  id,
  name: id,
  rank: 'A',
  grade_option_id: null,
  name_kana: '',
  is_active: true,
});

const pair = (n: number, teamGroupId?: string): MatchPair => ({
  player1: player(`a${n}`),
  player2: player(`b${n}`),
  rankDiff: 0,
  note: '',
  teamGroupId,
});

const pairs = [pair(0, 'g1'), pair(1), pair(2, 'g2'), pair(3, 'g1'), pair(4, 'gone')];

describe('individualPairIndices', () => {
  test('個人戦のペアと，今は無い団体戦のペアの添字を一覧の順に返す', () => {
    expect(individualPairIndices(pairs, new Set(['g1', 'g2']))).toEqual([1, 4]);
  });

  test('団体戦が無ければ全てのペアの添字を返す', () => {
    expect(individualPairIndices(pairs, new Set())).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('teamGroupPairIndices', () => {
  test('指定した団体戦のペアの添字だけを一覧の順に返す', () => {
    expect(teamGroupPairIndices(pairs, 'g1')).toEqual([0, 3]);
    expect(teamGroupPairIndices(pairs, 'g2')).toEqual([2]);
  });

  test('ペアが無い団体戦なら空の配列を返す', () => {
    expect(teamGroupPairIndices(pairs, 'none')).toEqual([]);
  });
});

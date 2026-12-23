// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { calculateRestScores, selectRestPlayer } from './rest-scoring';
import type { RestRecord } from './rest-scoring';
import type { MatchPlayer, PreferenceMap } from './types';

const mkPlayer = (id: string, rank = 'C'): MatchPlayer => ({
  id, name: id, rank, grade_option_id: null, name_kana: '', is_active: true,
});

const today = new Date('2026-04-03');

describe('calculateRestScores', () => {
  test('休み履歴がない場合は全員スコア0', () => {
    const players = [mkPlayer('p1'), mkPlayer('p2'), mkPlayer('p3')];
    const scores = calculateRestScores(players, [], new Map(), today);
    expect(scores.get('p1')).toBe(0);
    expect(scores.get('p2')).toBe(0);
    expect(scores.get('p3')).toBe(0);
  });

  test('直近に休んだ選手のスコアが高い', () => {
    const players = [mkPlayer('p1'), mkPlayer('p2')];
    const restHistory: RestRecord[] = [
      { player_id: 'p1', date: '2026-04-02', match_no: 1 },
    ];
    const scores = calculateRestScores(players, restHistory, new Map(), today);
    expect(scores.get('p1')!).toBeGreaterThan(0);
    expect(scores.get('p2')).toBe(0);
  });

  test('30日以上前の休みはスコアに影響しない', () => {
    const players = [mkPlayer('p1')];
    const restHistory: RestRecord[] = [
      { player_id: 'p1', date: '2026-02-01', match_no: 1 },
    ];
    const scores = calculateRestScores(players, restHistory, new Map(), today);
    expect(scores.get('p1')).toBe(0);
  });

  test('「休み」希望の選手はスコアが減算される', () => {
    const players = [mkPlayer('p1'), mkPlayer('p2')];
    const prefs: PreferenceMap = new Map([['p1', 'rest']]);
    const scores = calculateRestScores(players, [], prefs, today);
    expect(scores.get('p1')!).toBeLessThan(0);
    expect(scores.get('p2')).toBe(0);
  });
});

describe('selectRestPlayer', () => {
  test('休み履歴がない場合はいずれかの選手を返す', () => {
    const players = [mkPlayer('p1'), mkPlayer('p2')];
    const result = selectRestPlayer(players, [], new Map(), today);
    expect(result).not.toBeNull();
    expect(['p1', 'p2']).toContain(result!.id);
  });

  test('最近休んでいない選手が選ばれる', () => {
    const players = [mkPlayer('p1'), mkPlayer('p2'), mkPlayer('p3')];
    const restHistory: RestRecord[] = [
      { player_id: 'p1', date: '2026-04-02', match_no: 1 },
      { player_id: 'p2', date: '2026-04-01', match_no: 1 },
    ];
    // p3 は休み履歴なし → スコア最小 → 選ばれる
    const result = selectRestPlayer(players, restHistory, new Map(), today);
    expect(result).not.toBeNull();
    expect(result!.id).toBe('p3');
  });

  test('「休み」希望の選手が優先される', () => {
    const players = [mkPlayer('p1'), mkPlayer('p2')];
    const restHistory: RestRecord[] = [
      { player_id: 'p2', date: '2026-04-02', match_no: 1 },
    ];
    // p1 はスコア0、p2 はスコア>0 → 通常 p1 が選ばれる
    // p1 に rest 希望はなし、p2 に rest 希望をつける → p2 のスコアが下がる
    const prefs: PreferenceMap = new Map([['p2', 'rest']]);
    const result = selectRestPlayer(players, restHistory, prefs, today);
    // p2 のスコア = 減衰重み + (-0.5) → 1日前なので約 0.97 - 0.5 = 0.47 > 0 → p1(0) が選ばれる
    expect(result).not.toBeNull();
    expect(result!.id).toBe('p1');

    // より強いケース: 両者同スコアだが p1 に rest 希望
    const prefs2: PreferenceMap = new Map([['p1', 'rest']]);
    const result2 = selectRestPlayer(players, [], prefs2, today);
    // p1: -0.5、p2: 0 → p1 が選ばれる
    expect(result2).not.toBeNull();
    expect(result2!.id).toBe('p1');
  });

  test('候補が1人の場合はその選手を返す', () => {
    const players = [mkPlayer('p1')];
    const result = selectRestPlayer(players, [], new Map(), today);
    expect(result).not.toBeNull();
    expect(result!.id).toBe('p1');
  });
});

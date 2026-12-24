// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import { REFERENCE_PERIOD_TYPES } from '@/constants/match';

import type { MatchPair, MatchPlayer } from '../utils/types';
import type { RestRecord } from '../utils/rest-scoring';
import { searchBestMatches } from '../utils/search';

import type { MatchDecisionState, PlayerSelection } from './use-match-decision';
import { canDecideMatches, computeDecision } from './match-decision-compute';
import { createPair } from './match-decision-reducers';

// 計算はそのまま動かし，渡った上限だけを確かめる
vi.mock('../utils/search', { spy: true });

function player(id: string): MatchPlayer {
  return { id, name: id, rank: 'C', grade_option_id: null, name_kana: '', is_active: true };
}

const [a, b, c, d, e, f, g] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(player);

function makeState(players: MatchPlayer[], overrides: Partial<MatchDecisionState> = {}): MatchDecisionState {
  return {
    allPlayers: players,
    selectedIds: new Set(players.map((p) => p.id)),
    decidedPairs: [],
    lockedIndices: new Set<number>(),
    selection: null,
    restPlayer: null,
    restLocked: false,
    referencePeriod: { type: REFERENCE_PERIOD_TYPES.ALL },
    preferences: new Map(),
    saving: false,
    error: null,
    previousPairing: null,
    ...overrides,
  };
}

/** ペアに入っている選手の ID 一覧 */
function pairedIds(pairs: MatchPair[]): string[] {
  return pairs.flatMap((p) => [p.player1.id, p.player2.id]);
}

/** 最近休んでいない選手ほど休みに選ばれる．指定した選手以外を最近休ませて，休みに選ばれる選手を決め打ちする */
function restHistoryExcept(players: MatchPlayer[], exceptId: string): RestRecord[] {
  const today = new Date().toISOString().slice(0, 10);
  return players
    .filter((p) => p.id !== exceptId)
    .flatMap((p) => [1, 2, 3].map((no) => ({ player_id: p.id, date: today, match_no: no })));
}

const stalePairSelection: PlayerSelection = { source: 'pair', playerId: 'c', pairIndex: 1, position: 'player1' };

describe('computeDecision（選択の解除）', () => {
  test('ペアを組んだとき，選択していた選手（古いペアの添字を指す）は解除される', () => {
    const prev = makeState([a, b, c, d], {
      decidedPairs: [createPair(a, b), createPair(c, d)],
      selection: stalePairSelection,
    });
    const result = computeDecision(prev, [], []);
    expect(result.decidedPairs).toHaveLength(2);
    expect(result.selection).toBeNull();
  });

  test('組む相手がいない（参加者が 2 人未満）ときも，選択は解除される', () => {
    const prev = makeState([a, b, c, d], {
      decidedPairs: [createPair(a, b), createPair(c, d)],
      lockedIndices: new Set([0, 1]),
      selection: stalePairSelection,
    });
    const result = computeDecision(prev, [], []);
    expect(result.decidedPairs).toHaveLength(2);
    expect(result.selection).toBeNull();
  });

  test('サイドバーの選手を選んでいた場合も，選択は解除される', () => {
    const prev = makeState([a, b, c, d], { selection: { source: 'sidebar', playerId: 'a' } });
    const result = computeDecision(prev, [], []);
    expect(result.selection).toBeNull();
  });
});

describe('computeDecision（休みを固定していないときの奇数人数）', () => {
  test('1 人が休みになり，休みの固定は外れる．休みはどのペアにも入らない', () => {
    const players = [a, b, c, d, e];
    const prev = makeState(players);
    const result = computeDecision(prev, [], restHistoryExcept(players, 'c'));
    expect(result.restPlayer?.id).toBe('c');
    expect(result.restLocked).toBe(false);
    expect(result.decidedPairs).toHaveLength(2);
    expect(pairedIds(result.decidedPairs)).not.toContain('c');
    expect(new Set(pairedIds(result.decidedPairs))).toEqual(new Set(['a', 'b', 'd', 'e']));
  });

  test('前の休みが固定されていなければ休みは選び直され，前の休みも組み合わせ対象に戻る', () => {
    const players = [a, b, c, d, e];
    const prev = makeState(players, { restPlayer: a, restLocked: false });
    const result = computeDecision(prev, [], restHistoryExcept(players, 'e'));
    expect(result.restPlayer?.id).toBe('e');
    expect(result.restLocked).toBe(false);
    expect(pairedIds(result.decidedPairs)).toContain('a');
  });

  test('偶数人数なら休みは無くなる', () => {
    const prev = makeState([a, b, c, d], { restPlayer: a, restLocked: false });
    const result = computeDecision(prev, [], []);
    expect(result.restPlayer).toBeNull();
    expect(result.restLocked).toBe(false);
    expect(result.decidedPairs).toHaveLength(2);
  });
});

describe('computeDecision（休みを固定しているとき）', () => {
  test('残りが偶数なら，固定した休みを維持して残り全員を組む', () => {
    const players = [a, b, c, d, e];
    const prev = makeState(players, { restPlayer: a, restLocked: true });
    const result = computeDecision(prev, [], []);
    expect(result.restPlayer?.id).toBe('a');
    expect(result.restLocked).toBe(true);
    expect(new Set(pairedIds(result.decidedPairs))).toEqual(new Set(['b', 'c', 'd', 'e']));
  });

  test('残りが奇数なら，固定した休みを維持し，1 人をどのペアにも入れず未対戦に残す', () => {
    // 参加者 a〜f の 6 人．a が休み（固定）なので残りは 5 人（奇数）
    const players = [a, b, c, d, e, f];
    const prev = makeState(players, { restPlayer: a, restLocked: true });
    const result = computeDecision(prev, [], restHistoryExcept(players, 'd'));
    expect(result.restPlayer?.id).toBe('a');
    expect(result.restLocked).toBe(true);
    expect(result.decidedPairs).toHaveLength(2);
    const paired = pairedIds(result.decidedPairs);
    // 自動選出と同じ基準（最近休んでいない d）で 1 人が外れる
    expect(paired).not.toContain('d');
    expect(paired).not.toContain('a');
    expect(new Set(paired)).toEqual(new Set(['b', 'c', 'e', 'f']));
  });

  test('固定ペアがあって残りが奇数のときも，固定ペアと休みを維持し 1 人を未対戦に残す', () => {
    const players = [a, b, c, d, e, f, g];
    // 参加者 a〜f（g は不参加）．a 休み固定，(b, c) 固定ペア → 残り d・e・f の 3 人（奇数）
    const prev = makeState(players, {
      selectedIds: new Set(['a', 'b', 'c', 'd', 'e', 'f']),
      decidedPairs: [createPair(b, c), createPair(d, e)],
      lockedIndices: new Set([0]),
      restPlayer: a,
      restLocked: true,
    });
    const result = computeDecision(prev, [], restHistoryExcept(players, 'f'));
    expect(result.restPlayer?.id).toBe('a');
    expect(result.restLocked).toBe(true);
    expect(result.decidedPairs).toHaveLength(2);
    expect(result.decidedPairs[0].player1.id).toBe('b');
    expect(result.decidedPairs[0].player2.id).toBe('c');
    expect(result.lockedIndices).toEqual(new Set([0]));
    const paired = pairedIds(result.decidedPairs);
    expect(paired).not.toContain('f');
    expect(new Set(paired)).toEqual(new Set(['b', 'c', 'd', 'e']));
  });

  test('残りが 1 人だけなら，その 1 人を未対戦に残し固定ペアだけを返す', () => {
    const players = [a, b, c, d];
    const prev = makeState(players, {
      decidedPairs: [createPair(b, c)],
      lockedIndices: new Set([0]),
      restPlayer: a,
      restLocked: true,
      selection: stalePairSelection,
    });
    const result = computeDecision(prev, [], []);
    expect(result.restPlayer?.id).toBe('a');
    expect(result.restLocked).toBe(true);
    expect(result.decidedPairs).toHaveLength(1);
    expect(pairedIds(result.decidedPairs)).not.toContain('d');
    expect(result.lockedIndices).toEqual(new Set([0]));
    expect(result.selection).toBeNull();
  });
});

// 仕様（SPEC_01「探索方式」）: 画面の上限は 3 秒．利用者には設定させない
describe('computeDecision（探索時間の上限）', () => {
  test.each([
    { label: '省略すると 3 秒', args: [], expected: 3000 },
    { label: '渡した値をそのまま使う', args: [1234], expected: 1234 },
  ])('$label', ({ args, expected }) => {
    computeDecision(makeState([a, b, c, d]), [], [], ...args);
    expect(vi.mocked(searchBestMatches).mock.lastCall?.[2]?.settings?.timeLimitMs).toBe(expected);
  });
});

/** 仕様: ボタンを押せるかと，履歴を取り直した後に計算してよいかの両方に使う（Issue #354） */
describe('canDecideMatches', () => {
  const load = { ready: true, failed: false, retrying: false, onRetry: () => {} };
  const base = { historyLoad: load, saving: false, reshuffleCount: 4, unmatchedCount: 4 };

  test.each([
    { reshuffleCount: 0, unmatchedCount: 0, expected: false },
    { reshuffleCount: 1, unmatchedCount: 1, expected: false },
    { reshuffleCount: 2, unmatchedCount: 0, expected: false },
    { reshuffleCount: 2, unmatchedCount: 2, expected: true },
    { reshuffleCount: 3, unmatchedCount: 0, expected: false },
    { reshuffleCount: 3, unmatchedCount: 1, expected: true },
    { reshuffleCount: 4, unmatchedCount: 0, expected: true },
  ])('組み直しの対象が $reshuffleCount 人・未対戦が $unmatchedCount 人なら $expected', ({ expected, ...counts }) => {
    expect(canDecideMatches({ ...base, ...counts })).toBe(expected);
  });

  test('保存中は決められない', () => {
    expect(canDecideMatches({ ...base, saving: true })).toBe(false);
  });

  test.each([
    { label: '1 度も取得できていない', historyLoad: { ...load, ready: false }, expected: false },
    { label: '自分の保存が入っていない', historyLoad: { ...load, outdated: true }, expected: false },
    { label: '取り直しに失敗した（前回の履歴がある）', historyLoad: { ...load, failed: true }, expected: true },
    { label: '取得の状態を渡さない', historyLoad: undefined, expected: true },
  ])('履歴が「$label」なら $expected', ({ historyLoad, expected }) => {
    expect(canDecideMatches({ ...base, historyLoad })).toBe(expected);
  });
});

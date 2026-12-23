// @vitest-environment node
import { describe, test, it, expect } from 'vitest';

import { REFERENCE_PERIOD_TYPES } from '@/constants/match';

import type { MatchPlayer, MatchPair } from '../utils/types';

import type { MatchDecisionState } from './use-match-decision';
import {
  rebuildLockedIndices,
  shiftLockedIndices,
  createPair,
  replacePairPlayer,
  handleSelectSidebarPlayer,
  handleSelectPairPlayer,
  handleRemovePair,
  handleToggleLock,
  handleSetRestPlayer,
  handleToggleRestLock,
  handleSwapPlayers,
  handleReplaceWithUnmatched,
  handleSwapWithRest,
  handleSelectRestPlayer,
  handleReplaceRestFromSidebar,
  handleClearAllPairs,
} from './match-decision-reducers';

// テスト用の選手データ
const p1: MatchPlayer = { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true };
const p2: MatchPlayer = { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true };
const p3: MatchPlayer = { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true };
const p4: MatchPlayer = { id: 'p4', name: '高橋美咲', rank: 'D', grade_option_id: null, name_kana: '', is_active: true };
const p5: MatchPlayer = { id: 'p5', name: '田中健太', rank: 'E', grade_option_id: null, name_kana: '', is_active: true };

const allPlayers = [p1, p2, p3, p4, p5];

function makeState(overrides: Partial<MatchDecisionState> = {}): MatchDecisionState {
  return {
    allPlayers,
    selectedIds: new Set(allPlayers.map((p) => p.id)),
    decidedPairs: [],
    lockedIndices: new Set<number>(),
    selection: null,
    restPlayer: null,
    restLocked: false,
    referencePeriod: { type: REFERENCE_PERIOD_TYPES.ALL },
    searchTimeLimit: 3000,
    preferences: new Map(),
    saving: false,
    error: null,
    previousPairing: null,
    ...overrides,
  };
}

function makePair(player1: MatchPlayer, player2: MatchPlayer): MatchPair {
  return createPair(player1, player2);
}

// ── ヘルパーのテスト ──

describe('rebuildLockedIndices', () => {
  it.each([
    { name: '0 件なら空', count: 0, expected: new Set() },
    { name: '3 件なら {0,1,2}', count: 3, expected: new Set([0, 1, 2]) },
  ])('$name', ({ count, expected }) => {
    expect(rebuildLockedIndices(count)).toEqual(expected);
  });
});

describe('shiftLockedIndices', () => {
  it.each([
    {
      name: '削除位置より前はそのまま、後ろは -1',
      indices: new Set([0, 2, 4]),
      removed: 1,
      expected: new Set([0, 1, 3]),
    },
    {
      name: '削除位置自体は除外される',
      indices: new Set([0, 1, 2]),
      removed: 1,
      expected: new Set([0, 1]),
    },
  ])('$name', ({ indices, removed, expected }) => {
    expect(shiftLockedIndices(indices, removed)).toEqual(expected);
  });
});

describe('createPair', () => {
  test('ペアが作成され級差が計算される', () => {
    const pair = createPair(p1, p3); // A vs C → 級差 2
    expect(pair.player1.id).toBe('p1');
    expect(pair.player2.id).toBe('p3');
    expect(pair.rankDiff).toBe(2);
    expect(pair.note).toBe('');
  });
});

describe('replacePairPlayer', () => {
  test('指定位置の選手が差し替わり級差が再計算される', () => {
    const pairs = [makePair(p1, p2)]; // A vs B → 級差 1
    const result = replacePairPlayer(pairs, 0, 'player2', p4); // A vs D → 級差 3
    expect(result[0].player2.id).toBe('p4');
    expect(result[0].rankDiff).toBe(3);
    expect(result[0].note).toBe('');
  });

  test('元の配列は変更されない', () => {
    const pairs = [makePair(p1, p2)];
    replacePairPlayer(pairs, 0, 'player1', p3);
    expect(pairs[0].player1.id).toBe('p1');
  });
});

// ── 選択系のテスト ──

describe('handleSelectSidebarPlayer', () => {
  test('選択なし → 1人目選択', () => {
    const state = makeState();
    const result = handleSelectSidebarPlayer(state, 'p1');
    expect(result.selection).toEqual({ source: 'sidebar', playerId: 'p1' });
  });

  test('同じ選手を再クリック → 選択解除', () => {
    const state = makeState({ selection: { source: 'sidebar', playerId: 'p1' } });
    const result = handleSelectSidebarPlayer(state, 'p1');
    expect(result.selection).toBeNull();
  });

  test('サイドバー同士 → ペア作成', () => {
    const state = makeState({ selection: { source: 'sidebar', playerId: 'p1' } });
    const result = handleSelectSidebarPlayer(state, 'p2');
    expect(result.decidedPairs).toHaveLength(1);
    expect(result.decidedPairs![0].player1.id).toBe('p1');
    expect(result.decidedPairs![0].player2.id).toBe('p2');
    expect(result.selection).toBeNull();
  });

  test('ペア選択後にサイドバー → 差し替え', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({
      decidedPairs: pairs,
      selection: { source: 'pair', playerId: 'p1', pairIndex: 0, position: 'player1' },
    });
    const result = handleSelectSidebarPlayer(state, 'p3');
    expect(result.decidedPairs![0].player1.id).toBe('p3');
    expect(result.selection).toBeNull();
  });
});

describe('handleSelectPairPlayer', () => {
  test('選択なし → 1人目選択', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({ decidedPairs: pairs });
    const result = handleSelectPairPlayer(state, 0, 'player1', 'p1');
    expect(result.selection).toEqual({ source: 'pair', playerId: 'p1', pairIndex: 0, position: 'player1' });
  });

  test('同じ選手を再クリック → 選択解除', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({
      decidedPairs: pairs,
      selection: { source: 'pair', playerId: 'p1', pairIndex: 0, position: 'player1' },
    });
    const result = handleSelectPairPlayer(state, 0, 'player1', 'p1');
    expect(result.selection).toBeNull();
  });

  test('サイドバー選択後にペア → 差し替え', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({
      decidedPairs: pairs,
      selection: { source: 'sidebar', playerId: 'p3' },
    });
    const result = handleSelectPairPlayer(state, 0, 'player1', 'p1');
    expect(result.decidedPairs![0].player1.id).toBe('p3');
    expect(result.selection).toBeNull();
  });

  test('同一ペア内の入れ替え', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({
      decidedPairs: pairs,
      selection: { source: 'pair', playerId: 'p1', pairIndex: 0, position: 'player1' },
    });
    const result = handleSelectPairPlayer(state, 0, 'player2', 'p2');
    expect(result.decidedPairs![0].player1.id).toBe('p2');
    expect(result.decidedPairs![0].player2.id).toBe('p1');
  });

  test('異なるペア間の入れ替え', () => {
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({
      decidedPairs: pairs,
      selection: { source: 'pair', playerId: 'p1', pairIndex: 0, position: 'player1' },
    });
    const result = handleSelectPairPlayer(state, 1, 'player1', 'p3');
    expect(result.decidedPairs![0].player1.id).toBe('p3');
    expect(result.decidedPairs![1].player1.id).toBe('p1');
  });
});

// ── ペア管理系のテスト ──

describe('handleRemovePair', () => {
  test('ペアが削除される', () => {
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({ decidedPairs: pairs, lockedIndices: new Set([1]) });
    const result = handleRemovePair(state, 0);
    expect(result.decidedPairs).toHaveLength(1);
    expect(result.decidedPairs![0].player1.id).toBe('p3');
    expect(result.lockedIndices).toEqual(new Set([0]));
  });

  test('ペアを削除すると選択は解除される', () => {
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({
      decidedPairs: pairs,
      selection: { source: 'pair', playerId: 'p3', pairIndex: 1, position: 'player1' },
    });
    const result = handleRemovePair(state, 0);
    expect(result.selection).toBeNull();
  });

  test('末尾以外のペアを削除した後のサイドバー選手クリックは，別のペアを差し替えず 1 人目の選択になる', () => {
    // 2 組目（添字 1）の p3 を選んだまま 1 組目を削除すると，添字 1 のペアは無くなる（添字 0 に p3 のペアが詰まる）
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({
      decidedPairs: pairs,
      selection: { source: 'pair', playerId: 'p3', pairIndex: 1, position: 'player1' },
    });
    const afterRemove = { ...state, ...handleRemovePair(state, 0) };
    const result = handleSelectSidebarPlayer(afterRemove, 'p5');
    expect(result.decidedPairs).toBeUndefined();
    expect(result.selection).toEqual({ source: 'sidebar', playerId: 'p5' });
  });

  test('3 組の中央を削除した後も，末尾に詰まったペアが差し替わらない', () => {
    const p6: MatchPlayer = { ...p5, id: 'p6', name: '伊藤' };
    const p7: MatchPlayer = { ...p5, id: 'p7', name: '渡辺' };
    const players = [...allPlayers, p6, p7];
    // 3 組目（添字 2）の p5 を選んだまま 2 組目を削除する．古い添字 1 が残ると，詰まった (p5, p6) が差し替わる
    const pairs = [makePair(p1, p2), makePair(p3, p4), makePair(p5, p6)];
    const state = makeState({
      allPlayers: players,
      selectedIds: new Set(players.map((p) => p.id)),
      decidedPairs: pairs,
      selection: { source: 'pair', playerId: 'p5', pairIndex: 1, position: 'player1' },
    });
    const afterRemove = { ...state, ...handleRemovePair(state, 1) };
    const result = handleSelectSidebarPlayer(afterRemove, 'p7');
    expect(result.decidedPairs).toBeUndefined();
    expect(afterRemove.decidedPairs.map((p) => [p.player1.id, p.player2.id])).toEqual([
      ['p1', 'p2'],
      ['p5', 'p6'],
    ]);
  });
});

describe('handleClearAllPairs', () => {
  test('全ペア・休み・ロック・選択を初期化する', () => {
    const result = handleClearAllPairs();
    expect(result.decidedPairs).toEqual([]);
    expect(result.lockedIndices).toEqual(new Set());
    expect(result.selection).toBeNull();
    expect(result.restPlayer).toBeNull();
    expect(result.restLocked).toBe(false);
  });
});

describe('handleToggleLock', () => {
  it.each([
    { name: '未固定 → 固定', initial: new Set<number>(), expected: true },
    { name: '固定 → 解除', initial: new Set([0]), expected: false },
  ])('$name', ({ initial, expected }) => {
    const state = makeState({ lockedIndices: initial });
    const result = handleToggleLock(state, 0);
    expect(result.lockedIndices!.has(0)).toBe(expected);
  });
});

describe('handleSetRestPlayer', () => {
  test('休み選手を設定', () => {
    const state = makeState();
    const result = handleSetRestPlayer(state, p5);
    expect(result.restPlayer!.id).toBe('p5');
  });

  test('休み選手がペアに含まれていたらペアを除去', () => {
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({ decidedPairs: pairs, lockedIndices: new Set([0, 1]) });
    const result = handleSetRestPlayer(state, p3);
    expect(result.decidedPairs).toHaveLength(1);
    expect(result.decidedPairs![0].player1.id).toBe('p1');
    expect(result.lockedIndices).toEqual(new Set([0]));
  });

  test('null で休み選手を解除', () => {
    const state = makeState({ restPlayer: p5 });
    const result = handleSetRestPlayer(state, null);
    expect(result.restPlayer).toBeNull();
  });

  test('休み選手を設定すると選択は解除される', () => {
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({
      decidedPairs: pairs,
      selection: { source: 'pair', playerId: 'p4', pairIndex: 1, position: 'player2' },
    });
    const result = handleSetRestPlayer(state, p1);
    expect(result.selection).toBeNull();
  });

  test('null で休みを解除したときも選択は解除される', () => {
    const state = makeState({ restPlayer: p5, selection: { source: 'rest', playerId: 'p5' } });
    const result = handleSetRestPlayer(state, null);
    expect(result.selection).toBeNull();
    expect(result.restLocked).toBe(false);
  });
});

// ── ドラッグ系のテスト ──

describe('handleSwapPlayers', () => {
  test('同一ペア内の入れ替え', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({ decidedPairs: pairs });
    const result = handleSwapPlayers(state, 0, 'player1', 'p2');
    expect(result!.decidedPairs![0].player1.id).toBe('p2');
    expect(result!.decidedPairs![0].player2.id).toBe('p1');
  });

  test('異なるペア間の入れ替え', () => {
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({ decidedPairs: pairs });
    const result = handleSwapPlayers(state, 0, 'player1', 'p3');
    expect(result!.decidedPairs![0].player1.id).toBe('p3');
    expect(result!.decidedPairs![1].player1.id).toBe('p1');
  });

  test('無効なインデックスは null', () => {
    const state = makeState();
    expect(handleSwapPlayers(state, 99, 'player1', 'p1')).toBeNull();
  });

  test('存在しない選手 ID は null', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({ decidedPairs: pairs });
    expect(handleSwapPlayers(state, 0, 'player1', 'unknown')).toBeNull();
  });
});

describe('handleReplaceWithUnmatched', () => {
  test('サイドバー選手でペアの選手を差し替え', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({ decidedPairs: pairs });
    const result = handleReplaceWithUnmatched(state, 0, 'player1', 'p3');
    expect(result!.decidedPairs![0].player1.id).toBe('p3');
  });

  test('既にペアにいる選手での差し替えは null', () => {
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({ decidedPairs: pairs });
    expect(handleReplaceWithUnmatched(state, 0, 'player1', 'p3')).toBeNull();
  });

  test('無効なインデックスは null', () => {
    const state = makeState();
    expect(handleReplaceWithUnmatched(state, 99, 'player1', 'p1')).toBeNull();
  });

  test('存在しない選手 ID は null', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({ decidedPairs: pairs });
    expect(handleReplaceWithUnmatched(state, 0, 'player1', 'unknown')).toBeNull();
  });

  test('ロック済みペアへの差し替えは null', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({ decidedPairs: pairs, lockedIndices: new Set([0]) });
    expect(handleReplaceWithUnmatched(state, 0, 'player1', 'p3')).toBeNull();
  });
});

// ── 休みロック ──

describe('handleToggleRestLock', () => {
  it.each([
    { name: 'false → true にトグルされる', initial: false, expected: true },
    { name: 'true → false にトグルされる', initial: true, expected: false },
  ])('$name', ({ initial, expected }) => {
    const state = makeState({ restLocked: initial });
    expect(handleToggleRestLock(state)).toEqual({ restLocked: expected });
  });
});

// ── 休み↔ペア入れ替え ──

describe('handleSwapWithRest', () => {
  test('休み選手とペア内の選手を入れ替える', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({ decidedPairs: pairs, restPlayer: p5, restLocked: false });
    const result = handleSwapWithRest(state, 0, 'player1');
    expect(result).not.toBeNull();
    expect(result!.restPlayer!.id).toBe('p1');
    expect(result!.decidedPairs![0].player1.id).toBe('p5');
  });

  test('restLocked が true のとき null を返す', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({ decidedPairs: pairs, restPlayer: p5, restLocked: true });
    expect(handleSwapWithRest(state, 0, 'player1')).toBeNull();
  });

  test('restPlayer が null のときペアから除去して休みに設定する', () => {
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({ decidedPairs: pairs, restPlayer: null, lockedIndices: new Set([1]) });
    const result = handleSwapWithRest(state, 0, 'player1');
    expect(result).not.toBeNull();
    expect(result!.restPlayer!.id).toBe('p1');
    expect(result!.decidedPairs).toHaveLength(1);
    expect(result!.decidedPairs![0].player1.id).toBe('p3');
    // ロックインデックスが1つシフトされる
    expect(result!.lockedIndices).toEqual(new Set([0]));
  });

  test('無効な pairIndex のとき null を返す', () => {
    const state = makeState({ decidedPairs: [], restPlayer: p5 });
    expect(handleSwapWithRest(state, 0, 'player1')).toBeNull();
  });
});

describe('handleReplaceRestFromSidebar', () => {
  test('サイドバー選手を休みに設定する', () => {
    const state = makeState({ restPlayer: p1 });
    const result = handleReplaceRestFromSidebar(state, 'p5');
    expect(result).not.toBeNull();
    expect(result!.restPlayer!.id).toBe('p5');
    expect(result!.restLocked).toBe(false);
  });

  test('ペアに含まれる選手は対象外', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({ decidedPairs: pairs, restPlayer: p5 });
    expect(handleReplaceRestFromSidebar(state, 'p1')).toBeNull();
  });

  test('存在しない選手 ID は null を返す', () => {
    const state = makeState();
    expect(handleReplaceRestFromSidebar(state, 'unknown')).toBeNull();
  });

  test('restLocked が true のとき null を返す', () => {
    const state = makeState({ restPlayer: p1, restLocked: true });
    expect(handleReplaceRestFromSidebar(state, 'p5')).toBeNull();
  });
});

// ── 休みカードクリック ──

describe('handleSelectRestPlayer', () => {
  test('選択なし → 休み選手を選択状態にする', () => {
    const state = makeState({ restPlayer: p5, selection: null });
    const result = handleSelectRestPlayer(state);
    expect(result).not.toBeNull();
    expect(result!.selection).toEqual({ source: 'rest', playerId: 'p5' });
  });

  test('同じ選手を再クリック → 選択解除', () => {
    const state = makeState({ restPlayer: p5, selection: { source: 'rest', playerId: 'p5' } });
    const result = handleSelectRestPlayer(state);
    expect(result).not.toBeNull();
    expect(result!.selection).toBeNull();
  });

  test('前回がサイドバー → サイドバー選手を休みに設定', () => {
    const state = makeState({
      restPlayer: p5,
      selection: { source: 'sidebar', playerId: 'p3' },
    });
    const result = handleSelectRestPlayer(state);
    expect(result).not.toBeNull();
    expect(result!.restPlayer!.id).toBe('p3');
    expect(result!.selection).toBeNull();
  });

  test('前回がペア → ペア選手と休みを入れ替え', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({
      decidedPairs: pairs,
      restPlayer: p5,
      selection: { source: 'pair', playerId: 'p1', pairIndex: 0, position: 'player1' },
    });
    const result = handleSelectRestPlayer(state);
    expect(result).not.toBeNull();
    expect(result!.restPlayer!.id).toBe('p1');
    expect(result!.decidedPairs![0].player1.id).toBe('p5');
    expect(result!.selection).toBeNull();
  });

  test('restLocked が true のとき null を返す', () => {
    const state = makeState({ restPlayer: p5, restLocked: true });
    expect(handleSelectRestPlayer(state)).toBeNull();
  });

  test('休み未設定 & 選択なし → 空の休みレーンを選択状態にする', () => {
    const state = makeState({ restPlayer: null, selection: null });
    const result = handleSelectRestPlayer(state);
    expect(result).not.toBeNull();
    expect(result!.selection).toEqual({ source: 'rest', playerId: '' });
  });

  test('休み未設定 & サイドバー選択 → サイドバー選手を休みに設定', () => {
    const state = makeState({
      restPlayer: null,
      selection: { source: 'sidebar', playerId: 'p3' },
    });
    const result = handleSelectRestPlayer(state);
    expect(result).not.toBeNull();
    expect(result!.restPlayer!.id).toBe('p3');
    expect(result!.selection).toBeNull();
  });

  test('休み未設定 & ペア選択 → ペアから選手を除去して休みに設定', () => {
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({
      decidedPairs: pairs,
      restPlayer: null,
      selection: { source: 'pair', playerId: 'p1', pairIndex: 0, position: 'player1' },
    });
    const result = handleSelectRestPlayer(state);
    expect(result).not.toBeNull();
    expect(result!.restPlayer!.id).toBe('p1');
    expect(result!.decidedPairs).toHaveLength(1);
    expect(result!.decidedPairs![0].player1.id).toBe('p3');
  });
});

describe('handleSelectPairPlayer（rest 分岐）', () => {
  test('前回が空の休みレーン → ペアから除去して休みに設定', () => {
    const pairs = [makePair(p1, p2), makePair(p3, p4)];
    const state = makeState({
      decidedPairs: pairs,
      restPlayer: null,
      selection: { source: 'rest', playerId: '' },
    });
    const result = handleSelectPairPlayer(state, 0, 'player1', 'p1');
    expect(result.restPlayer!.id).toBe('p1');
    expect(result.decidedPairs).toHaveLength(1);
    expect(result.selection).toBeNull();
  });

  test('前回が休み → 休み選手とペア選手を入れ替え', () => {
    const pairs = [makePair(p1, p2)];
    const state = makeState({
      decidedPairs: pairs,
      restPlayer: p5,
      selection: { source: 'rest', playerId: 'p5' },
    });
    const result = handleSelectPairPlayer(state, 0, 'player2', 'p2');
    expect(result.restPlayer!.id).toBe('p2');
    expect(result.decidedPairs![0].player2.id).toBe('p5');
    expect(result.selection).toBeNull();
  });
});

describe('handleSelectSidebarPlayer（rest 分岐）', () => {
  test('前回が空の休みレーン → サイドバー選手を休みに設定', () => {
    const state = makeState({
      restPlayer: null,
      selection: { source: 'rest', playerId: '' },
    });
    const result = handleSelectSidebarPlayer(state, 'p3');
    expect(result.restPlayer!.id).toBe('p3');
    expect(result.selection).toBeNull();
  });

  test('前回が休み → サイドバー選手を休みに設定', () => {
    const state = makeState({
      restPlayer: p5,
      selection: { source: 'rest', playerId: 'p5' },
    });
    const result = handleSelectSidebarPlayer(state, 'p3');
    expect(result.restPlayer!.id).toBe('p3');
    expect(result.selection).toBeNull();
  });
});

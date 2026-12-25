// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { draftOf, draftPair, draftPlayer, pid } from '@/test-utils/match-draft';

import type { MatchDecisionState, PlayerSelection } from '../hooks/use-match-decision';
import { hydrateDraft, type DraftState } from './draft-state';
import {
  clickPairPlayer,
  clickRest,
  clickSidebarPlayer,
  resolveSelection,
  swapAction,
  type ClickResult,
  type LocalSelection,
} from './player-selection';
import { toMatchPlayer } from './types';

/**
 * 今の挙動を固定する特性化テスト．
 * 選手 1・2 と 3・4 がペア，5 が休み，6・7 が未対戦，8 は参加していない
 */
const [P1, P2, P3, P4, P5, P6, P7, P8] = [1, 2, 3, 4, 5, 6, 7, 8].map(pid);
const PLAYERS = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => toMatchPlayer(draftPlayer(n)));
const PAIR_A = draftPair(P1, P2);
const PAIR_B = draftPair(P3, P4);

function stateOf(overrides: Partial<DraftState> = {}): MatchDecisionState {
  const draft = draftOf({
    participantIds: [P1, P2, P3, P4, P5, P6, P7],
    pairs: [PAIR_A, PAIR_B],
    restPlayerId: P5,
    ...overrides,
  });
  return hydrateDraft(draft, PLAYERS);
}

const STATE = stateOf();
const NO_REST = stateOf({ restPlayerId: null });
const REST_LOCKED = stateOf({ restLocked: true });

const SIDEBAR_P6: PlayerSelection = { source: 'sidebar', playerId: P6 };
const PAIR_P1: PlayerSelection = { source: 'pair', playerId: P1, pairIndex: 0, position: 'player1' };
const REST_P5: PlayerSelection = { source: 'rest', playerId: P5 };
const EMPTY_REST: PlayerSelection = { source: 'rest', playerId: '' };

describe('resolveSelection', () => {
  test('選択が無ければ null', () => {
    expect(resolveSelection(STATE, null)).toBeNull();
  });

  test.each<{ label: string; state: MatchDecisionState; selection: LocalSelection; expected: PlayerSelection }>([
    { label: '未対戦の選手', state: STATE, selection: { source: 'sidebar', playerId: P6 }, expected: SIDEBAR_P6 },
    { label: '休みの選手', state: STATE, selection: { source: 'rest', playerId: P5 }, expected: REST_P5 },
    { label: '空の休みの欄', state: NO_REST, selection: { source: 'rest', playerId: '' }, expected: EMPTY_REST },
    {
      label: 'ペアの左の選手',
      state: STATE,
      selection: { source: 'pair', playerId: P1 },
      expected: PAIR_P1,
    },
    {
      label: 'ペアの右の選手',
      state: STATE,
      selection: { source: 'pair', playerId: P4 },
      expected: { source: 'pair', playerId: P4, pairIndex: 1, position: 'player2' },
    },
    {
      label: '前のペアが消えて添字がずれた選手',
      state: stateOf({ pairs: [PAIR_B] }),
      selection: { source: 'pair', playerId: P3 },
      expected: { source: 'pair', playerId: P3, pairIndex: 0, position: 'player1' },
    },
    {
      label: '別のペアだけが固定された選手',
      state: stateOf({ pairs: [PAIR_A, { ...PAIR_B, locked: true }] }),
      selection: { source: 'pair', playerId: P1 },
      expected: PAIR_P1,
    },
  ])('今の位置に直す（$label）', ({ state, selection, expected }) => {
    expect(resolveSelection(state, selection)).toEqual(expected);
  });

  test.each<{ label: string; state: MatchDecisionState; selection: LocalSelection }>([
    { label: '未対戦で選んだ選手がペアに入った', state: STATE, selection: { source: 'sidebar', playerId: P1 } },
    { label: '未対戦で選んだ選手が休みになった', state: STATE, selection: { source: 'sidebar', playerId: P5 } },
    { label: '未対戦で選んだ選手が参加から外れた', state: STATE, selection: { source: 'sidebar', playerId: P8 } },
    { label: '休みが別の選手に替わった', state: STATE, selection: { source: 'rest', playerId: P6 } },
    { label: '休みの選手がいなくなった', state: NO_REST, selection: { source: 'rest', playerId: P5 } },
    { label: '空で選んだ休みの欄に選手が入った', state: STATE, selection: { source: 'rest', playerId: '' } },
    { label: '休みが固定された', state: REST_LOCKED, selection: { source: 'rest', playerId: P5 } },
    {
      label: 'ペアが無くなった',
      state: stateOf({ pairs: [PAIR_A] }),
      selection: { source: 'pair', playerId: P3 },
    },
    {
      label: 'ペアが固定された',
      state: stateOf({ pairs: [{ ...PAIR_A, locked: true }, PAIR_B] }),
      selection: { source: 'pair', playerId: P1 },
    },
  ])('選択なしになる（$label）', ({ state, selection }) => {
    expect(resolveSelection(state, selection)).toBeNull();
  });
});

describe('clickSidebarPlayer', () => {
  test.each<{ label: string; selection: PlayerSelection | null; expected: ClickResult }>([
    { label: '選択なし → 選ぶ', selection: null, expected: { selection: { source: 'sidebar', playerId: P7 } } },
    {
      label: '同じ選手 → 選択を消す',
      selection: { source: 'sidebar', playerId: P7 },
      expected: { selection: null },
    },
    {
      label: '未対戦 → ペアを作る（先に選んだ選手が左）',
      selection: SIDEBAR_P6,
      expected: { action: { type: 'createPair', playerIds: [P6, P7] } },
    },
    {
      label: '休み → クリックした選手を休みにする',
      selection: REST_P5,
      expected: { action: { type: 'assignRest', playerId: P7 } },
    },
    {
      label: '空の休みの欄 → クリックした選手を休みにする',
      selection: EMPTY_REST,
      expected: { action: { type: 'assignRest', playerId: P7 } },
    },
    {
      label: 'ペア → 選んでいた選手をクリックした選手に替える',
      selection: PAIR_P1,
      expected: { action: { type: 'replacePlayer', outId: P1, inId: P7 } },
    },
  ])('$label', ({ selection, expected }) => {
    expect(clickSidebarPlayer(selection, P7)).toEqual(expected);
  });
});

describe('clickPairPlayer', () => {
  test.each<{ label: string; selection: PlayerSelection | null; playerId: string; expected: ClickResult }>([
    {
      label: '選択なし → 選ぶ',
      selection: null,
      playerId: P1,
      expected: { selection: { source: 'pair', playerId: P1 } },
    },
    { label: '同じ選手 → 選択を消す', selection: PAIR_P1, playerId: P1, expected: { selection: null } },
    {
      label: '未対戦 → クリックした選手を，選んでいた選手に替える',
      selection: SIDEBAR_P6,
      playerId: P3,
      expected: { action: { type: 'replacePlayer', outId: P3, inId: P6 } },
    },
    {
      label: '休み → クリックした選手と休みの選手を入れ替える',
      selection: REST_P5,
      playerId: P3,
      expected: { action: { type: 'movePlayerToRest', playerId: P3, restId: P5 } },
    },
    {
      label: '空の休みの欄 → クリックした選手を休みにする（restId は空文字でなく null）',
      selection: EMPTY_REST,
      playerId: P3,
      expected: { action: { type: 'movePlayerToRest', playerId: P3, restId: null } },
    },
    {
      label: '別のペア → 2 人を入れ替える（partners は操作したときの相手）',
      selection: PAIR_P1,
      playerId: P4,
      expected: { action: { type: 'swapPlayers', a: P1, b: P4, partners: { a: P2, b: P3 } } },
    },
    {
      label: '同じペアの相手 → 左右を入れ替える',
      selection: PAIR_P1,
      playerId: P2,
      expected: { action: { type: 'setPairSides', p1: P2, p2: P1 } },
    },
  ])('$label', ({ selection, playerId, expected }) => {
    expect(clickPairPlayer(STATE, selection, playerId)).toEqual(expected);
  });
});

// 過去の不具合（b361d48）: 選んだペアが無くなった後に別の選手を選ぶと画面が落ちた
describe('選んだペアが無くなった後のクリック', () => {
  const LOCAL: LocalSelection = { source: 'pair', playerId: P3 };
  const STALE: PlayerSelection = { source: 'pair', playerId: P3, pairIndex: 1, position: 'player1' };
  const removed = stateOf({ pairs: [PAIR_A] });

  test('選択は解けていて，別のペアの選手のクリックは 1 回目の選択になる', () => {
    const selection = resolveSelection(removed, LOCAL);
    expect(clickPairPlayer(removed, selection, P1)).toEqual({ selection: { source: 'pair', playerId: P1 } });
  });

  test('選択は解けていて，未対戦の選手のクリックは 1 回目の選択になる', () => {
    const selection = resolveSelection(removed, LOCAL);
    expect(clickSidebarPlayer(selection, P6)).toEqual({ selection: SIDEBAR_P6 });
  });

  test('古い位置（範囲外の添字）の選択のまま別のペアの選手をクリックしても，例外を投げず選択を消す', () => {
    expect(clickPairPlayer(removed, STALE, P1)).toEqual({ selection: null });
  });
});

describe('clickRest', () => {
  test.each<{ label: string; state: MatchDecisionState; selection: PlayerSelection | null; expected: ClickResult }>([
    { label: '選択なし → 休みの選手を選ぶ', state: STATE, selection: null, expected: { selection: REST_P5 } },
    {
      label: '選択なしで欄が空 → 空の欄を選ぶ（playerId は空文字）',
      state: NO_REST,
      selection: null,
      expected: { selection: EMPTY_REST },
    },
    {
      label: '未対戦 → 選んでいた選手を休みにする',
      state: STATE,
      selection: SIDEBAR_P6,
      expected: { action: { type: 'assignRest', playerId: P6 } },
    },
    {
      label: '未対戦で欄が空 → 選んでいた選手を休みにする',
      state: NO_REST,
      selection: SIDEBAR_P6,
      expected: { action: { type: 'assignRest', playerId: P6 } },
    },
    {
      label: 'ペア → 選んでいた選手と休みの選手を入れ替える',
      state: STATE,
      selection: PAIR_P1,
      expected: { action: { type: 'movePlayerToRest', playerId: P1, restId: P5 } },
    },
    {
      label: 'ペアで欄が空 → 選んでいた選手を休みにする（restId は null）',
      state: NO_REST,
      selection: PAIR_P1,
      expected: { action: { type: 'movePlayerToRest', playerId: P1, restId: null } },
    },
    { label: '休み → 選択を消す', state: STATE, selection: REST_P5, expected: { selection: null } },
    { label: '空の休みの欄 → 選択を消す', state: NO_REST, selection: EMPTY_REST, expected: { selection: null } },
  ])('$label', ({ state, selection, expected }) => {
    expect(clickRest(state, selection)).toEqual(expected);
  });

  test.each<{ label: string; selection: PlayerSelection | null }>([
    { label: '選択なし', selection: null },
    { label: '未対戦', selection: SIDEBAR_P6 },
    { label: 'ペア', selection: PAIR_P1 },
  ])('休みが固定されていれば何もせず，選択もそのまま（$label）', ({ selection }) => {
    expect(clickRest(REST_LOCKED, selection)).toEqual({ selection });
  });
});

describe('swapAction', () => {
  test('別のペアの 2 人は，それぞれの相手を付けた入れ替えになる', () => {
    expect(swapAction(STATE, P2, P3)).toEqual({ type: 'swapPlayers', a: P2, b: P3, partners: { a: P1, b: P4 } });
  });

  test.each([
    { label: '左 → 右', a: P3, b: P4 },
    { label: '右 → 左', a: P4, b: P3 },
  ])('同じペアの 2 人は，指定の順によらず今と逆の左右になる（$label）', ({ a, b }) => {
    expect(swapAction(STATE, a, b)).toEqual({ type: 'setPairSides', p1: P4, p2: P3 });
  });

  test.each([
    { label: '1 人目', a: P6, b: P1 },
    { label: '2 人目', a: P1, b: P6 },
  ])('ペアに入っていない選手がいれば null（$label）', ({ a, b }) => {
    expect(swapAction(STATE, a, b)).toBeNull();
  });
});

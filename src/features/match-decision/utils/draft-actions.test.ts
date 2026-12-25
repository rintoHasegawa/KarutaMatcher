// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { draftOf, draftPair, draftPlayer, pid } from '@/test-utils/match-draft';

import { applyDraftAction, countLostPairs, type DraftAction } from './draft-actions';
import type { DraftState } from './draft-state';
import { toMatchPlayer } from './types';

/**
 * 仕様（SPEC_01「リアルタイム同期」>「下書きの共有」）: 操作は選手 ID で対象を指し，他の人が先に変えた
 * 最新の下書きに適用し直しても，操作したときと同じ選手・ペアに当たる．対象が無くなっていれば捨てる（null）
 */
const [P1, P2, P3, P4, P5, P6, P7, P8] = [1, 2, 3, 4, 5, 6, 7, 8].map(pid);
const PLAYERS = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => toMatchPlayer(draftPlayer(n)));
const G1 = { id: pid(201), team1Name: '東京', team2Name: '大阪' };

const PAIR_A = draftPair(P1, P2);
const PAIR_B = draftPair(P3, P4);
const PAIR_C = draftPair(P5, P6);
const ref = ({ p1, p2 }: { p1: string; p2: string }) => ({ p1, p2 });

const BASE = draftOf({ participantIds: [P1, P2, P3, P4, P5, P6], pairs: [PAIR_A, PAIR_B, PAIR_C] });

const apply = (draft: DraftState, action: DraftAction) => applyDraftAction(draft, action, PLAYERS);
/** 操作を順に適用する（どれも適用できること） */
function applyAll(draft: DraftState, ...actions: DraftAction[]): DraftState {
  return actions.reduce((current, action) => {
    const next = apply(current, action);
    if (!next) throw new Error(`適用できない操作: ${action.type}`);
    return next;
  }, draft);
}

describe('他の人が前のペアを削除した後の再適用', () => {
  const afterA = applyAll(BASE, { type: 'removePair', pair: ref(PAIR_A) });

  test.each<{ label: string; action: DraftAction; expected: DraftState['pairs'] }>([
    {
      label: '固定',
      action: { type: 'setPairLocked', pair: ref(PAIR_C), locked: true },
      expected: [PAIR_B, { ...PAIR_C, locked: true }],
    },
    {
      label: '選手の入れ替え',
      action: { type: 'swapPlayers', a: P3, b: P5, partners: { a: P4, b: P6 } },
      expected: [draftPair(P5, P4), draftPair(P3, P6)],
    },
    {
      label: '左右の入れ替え',
      action: { type: 'setPairSides', p1: P6, p2: P5 },
      expected: [PAIR_B, draftPair(P6, P5)],
    },
    {
      label: '未対戦の選手との差し替え',
      action: { type: 'replacePlayer', outId: P5, inId: P1 },
      expected: [PAIR_B, draftPair(P1, P6)],
    },
    {
      label: '団体戦の作成',
      action: { type: 'createTeamGroup', group: G1, pairs: [ref(PAIR_C)] },
      expected: [PAIR_B, { ...PAIR_C, teamGroupId: G1.id }],
    },
    { label: '削除', action: { type: 'removePair', pair: ref(PAIR_C) }, expected: [PAIR_B] },
  ])('後ろのペアへの操作（$label）は，正しいペアに当たる', ({ action, expected }) => {
    expect(apply(afterA, action)?.pairs).toEqual(expected);
  });

  test('後ろのペアの団体戦への追加は，正しいペアに当たる', () => {
    const base = applyAll(
      BASE,
      { type: 'createTeamGroup', group: G1, pairs: [ref(PAIR_B)] },
      { type: 'removePair', pair: ref(PAIR_A) },
    );
    expect(apply(base, { type: 'addPairsToTeamGroup', groupId: G1.id, pairs: [ref(PAIR_C)] })?.pairs).toEqual([
      { ...PAIR_B, teamGroupId: G1.id },
      { ...PAIR_C, teamGroupId: G1.id },
    ]);
  });

  test.each<DraftAction>([
    { type: 'setPairLocked', pair: ref(PAIR_A), locked: true },
    { type: 'setPairSides', p1: P2, p2: P1 },
    { type: 'swapPlayers', a: P1, b: P3, partners: { a: P2, b: P4 } },
    { type: 'replacePlayer', outId: P1, inId: P2 },
    { type: 'movePlayerToRest', playerId: P1, restId: null },
    { type: 'removePairFromTeamGroup', pair: ref(PAIR_A) },
  ])('消えたペアへの操作（$type）は捨てる', (action) => {
    expect(apply(afterA, action)).toBeNull();
  });

  test('同じペアの削除は，すでにそうなっているものとして扱う', () => {
    expect(apply(afterA, { type: 'removePair', pair: ref(PAIR_A) })).toBe(afterA);
  });
});

describe('同じ操作・逆の操作が重なったとき', () => {
  test('同じ選手を 2 人が「参加」にしても参加のまま（重複もしない）', () => {
    const on: DraftAction = { type: 'setParticipant', playerId: P7, on: true };
    const once = applyAll(BASE, on);
    expect(once.participantIds).toEqual([...BASE.participantIds, P7]);
    expect(apply(once, on)).toBe(once);
  });

  test.each<DraftAction>([
    { type: 'setPairLocked', pair: ref(PAIR_B), locked: true },
    { type: 'setPairSides', p1: P4, p2: P3 },
    { type: 'swapPlayers', a: P1, b: P3, partners: { a: P2, b: P4 } },
    { type: 'createTeamGroup', group: G1, pairs: [ref(PAIR_A)] },
  ])('$type を 2 回適用しても打ち消し合わない', (action) => {
    const once = applyAll(BASE, action);
    expect(once).not.toEqual(BASE);
    expect(apply(once, action)).toBe(once);
  });

  test('左右が入れ替わっていても同じペアとして固定する', () => {
    const swapped = applyAll(BASE, { type: 'setPairSides', p1: P2, p2: P1 });
    expect(apply(swapped, { type: 'setPairLocked', pair: ref(PAIR_A), locked: true })?.pairs[0]).toEqual(
      draftPair(P2, P1, { locked: true }),
    );
  });

  test.each<DraftAction>([
    { type: 'removePair', pair: ref(PAIR_B) },
    { type: 'replacePlayer', outId: P3, inId: P7 },
    { type: 'swapPlayers', a: P3, b: P5, partners: { a: P4, b: P6 } },
    { type: 'movePlayerToRest', playerId: P3, restId: null },
  ])('他の人が先に固定したペアは $type で崩さない', (action) => {
    const locked = applyAll(
      BASE,
      { type: 'setParticipant', playerId: P7, on: true },
      { type: 'setPairLocked', pair: ref(PAIR_B), locked: true },
    );
    expect(apply(locked, action)).toBeNull();
  });
});

describe('参加者・出欠', () => {
  test('参加者から外すと，その選手のペア・休みも外れる', () => {
    const next = applyAll(BASE, { type: 'setParticipant', playerId: P1, on: false });
    expect(next.pairs).toEqual([PAIR_B, PAIR_C]);
    expect(next.participantIds).toEqual([P2, P3, P4, P5, P6]);
  });

  test('固定中のペアの選手も参加者から外せ，相手は参加者のまま残る', () => {
    const locked = applyAll(BASE, { type: 'setPairLocked', pair: ref(PAIR_A), locked: true });
    const next = applyAll(locked, { type: 'setParticipant', playerId: P1, on: false });
    expect(next.pairs).toEqual([PAIR_B, PAIR_C]);
    expect(next.participantIds).toContain(P2);
  });

  test('固定中の休みの選手も参加者から外せる', () => {
    const base = applyAll(
      BASE,
      { type: 'setParticipant', playerId: P7, on: true },
      { type: 'assignRest', playerId: P7 },
      { type: 'setRestLocked', playerId: P7, locked: true },
    );
    expect(applyAll(base, { type: 'setParticipant', playerId: P7, on: false })).toEqual(BASE);
  });

  test.each<DraftAction>([
    { type: 'setParticipant', playerId: P1, on: false },
    { type: 'clearParticipants' },
    { type: 'applyAttendanceSlot', choiceId: pid(101), playerIds: [P2, P3] },
  ])('外した人の対戦希望は消え，参加者に戻しても戻らない（$type）', (action) => {
    const base = applyAll(BASE, { type: 'setPreference', playerId: P1, preference: 'stronger' });
    const removed = applyAll(base, action);
    expect(removed.preferences).toEqual({});
    expect(applyAll(removed, { type: 'setParticipant', playerId: P1, on: true }).preferences).toEqual({});
  });

  test('時間帯の適用は参加者を置き換え，残る選手だけのペアは残す', () => {
    const next = applyAll(BASE, { type: 'applyAttendanceSlot', choiceId: pid(101), playerIds: [P1, P2, P3] });
    expect(next).toMatchObject({ attendanceChoiceId: pid(101), participantIds: [P1, P2, P3], pairs: [PAIR_A] });
  });

  test('読み直した出欠は，適用するときに選ばれている時間帯の参加者だけを選び直す', () => {
    const refresh: DraftAction = {
      type: 'refreshAttendanceSlots',
      slots: [
        { choiceId: pid(101), playerIds: [P1, P2] },
        { choiceId: pid(102), playerIds: [P3, P4] },
      ],
    };
    // 読み直しを待つ間に，他の人が時間帯を 101 から 102 に替えていた
    const changed = applyAll(BASE, { type: 'applyAttendanceSlot', choiceId: pid(102), playerIds: [P3] });
    expect(apply(changed, refresh)).toMatchObject({ attendanceChoiceId: pid(102), participantIds: [P3, P4] });
    // 「使わない」・読み直した出欠に無い時間帯なら何も変えない
    expect(apply(BASE, refresh)).toBe(BASE);
    const other = applyAll(BASE, { type: 'setAttendanceChoice', choiceId: pid(103) });
    expect(apply(other, refresh)).toBe(other);
  });

  test('加える操作は今の参加者に足し，全解除は全員とペアを外す．「使わない」は参加者を変えない', () => {
    expect(applyAll(BASE, { type: 'addParticipants', playerIds: [P6, P7] }).participantIds).toEqual([
      ...BASE.participantIds,
      P7,
    ]);
    expect(applyAll(BASE, { type: 'clearParticipants' })).toMatchObject({ participantIds: [], pairs: [] });
    const chosen = applyAll(BASE, { type: 'setAttendanceChoice', choiceId: pid(101) });
    expect(applyAll(chosen, { type: 'setAttendanceChoice', choiceId: null })).toEqual(BASE);
  });
});

describe('休み', () => {
  const ODD = draftOf({ participantIds: [P1, P2, P3, P4, P5], pairs: [PAIR_A, PAIR_B] });
  const RESTED = applyAll(ODD, { type: 'assignRest', playerId: P5 });

  test('未対戦の選手を休みにする．ペアの選手を休みにすると今の休みの選手と入れ替わる', () => {
    expect(RESTED.restPlayerId).toBe(P5);
    const swapped = applyAll(RESTED, { type: 'movePlayerToRest', playerId: P3, restId: P5 });
    expect(swapped).toMatchObject({ restPlayerId: P3, pairs: [PAIR_A, draftPair(P5, P4)] });
  });

  test('他の人が休みを替えた後の固定・解除は，替わった後の選手に当てない', () => {
    const changed = applyAll(RESTED, { type: 'movePlayerToRest', playerId: P3, restId: P5 });
    expect(apply(changed, { type: 'setRestLocked', playerId: P5, locked: true })).toBeNull();
    expect(apply(changed, { type: 'clearRest', playerId: P5 })).toBe(changed);
  });

  // 掴んだ・選んだ休みの選手（P5）の代わりに，替わった後の休みの選手（P3）がペアに入らないこと
  test('他の人が休みを替えた後の休みとの入れ替えは，選んでいない選手を動かさずに捨てる', () => {
    const changed = applyAll(RESTED, { type: 'movePlayerToRest', playerId: P3, restId: P5 });
    expect(apply(changed, { type: 'movePlayerToRest', playerId: P1, restId: P5 })).toBeNull();
    // 休みがいなかった・いなくなった場合も同じ
    expect(apply(RESTED, { type: 'movePlayerToRest', playerId: P1, restId: null })).toBeNull();
    const cleared = applyAll(RESTED, { type: 'clearRest', playerId: P5 });
    expect(apply(cleared, { type: 'movePlayerToRest', playerId: P1, restId: P5 })).toBeNull();
  });

  test('固定した休みは，解除・ペアの選手との入れ替え・別の選手の指定で替えない', () => {
    const locked = applyAll(RESTED, { type: 'setRestLocked', playerId: P5, locked: true });
    expect(apply(locked, { type: 'clearRest', playerId: P5 })).toBeNull();
    expect(apply(locked, { type: 'movePlayerToRest', playerId: P1, restId: P5 })).toBeNull();
    const open = applyAll(locked, { type: 'removePair', pair: ref(PAIR_A) });
    expect(apply(open, { type: 'assignRest', playerId: P1 })).toBeNull();
  });
});

test('設定・対戦希望・団体戦の解散は，ほかの項目を変えずに反映する', () => {
  const base = applyAll(BASE, { type: 'createTeamGroup', group: G1, pairs: [ref(PAIR_A), ref(PAIR_B)] });
  expect(applyAll(base, { type: 'setPreference', playerId: P1, preference: 'even' })).toEqual({
    ...base,
    preferences: { [P1]: 'even' },
  });
  expect(applyAll(base, { type: 'setReferencePeriod', period: { type: 'recent_days', days: 7 } })).toEqual({
    ...base,
    referencePeriod: { type: 'recent_days', days: 7 },
  });
  expect(applyAll(base, { type: 'dissolveTeamGroup', groupId: G1.id })).toEqual(BASE);
});

// 計算の間（最大で探索時間）に他の人の操作が入るのは普通に起きる
describe('自動の組み合わせの結果の再適用', () => {
  const decision = (overrides: Partial<Extract<DraftAction, { type: 'applyDecision' }>> = {}) =>
    ({
      type: 'applyDecision',
      pairs: [
        [P1, P3],
        [P2, P5],
        [P4, P6],
      ].map(([p1, p2]) => ({ p1, p2, note: '', fromLocked: false })),
      restPlayerId: null,
      restLocked: false,
      previousPairing: [{ p1: P1, p2: P3 }],
      ...overrides,
    }) satisfies DraftAction;

  test('重ならなければ結果どおりの組み合わせになる', () => {
    const next = applyAll(BASE, decision());
    expect(next.pairs).toEqual([draftPair(P1, P3), draftPair(P2, P5), draftPair(P4, P6)]);
    expect(next.previousPairing).toEqual([{ p1: P1, p2: P3 }]);
  });

  test('計算の間に固定されたペアは残し，その選手を含む結果は捨てる（余った選手は未対戦）', () => {
    const locked = applyAll(BASE, { type: 'setPairLocked', pair: ref(PAIR_B), locked: true });
    expect(applyAll(locked, decision()).pairs).toEqual([{ ...PAIR_B, locked: true }, draftPair(P2, P5)]);
  });

  test('計算の間に固定された休みは残し，結果の休みに替えない', () => {
    const base = applyAll(
      draftOf({ participantIds: [P1, P2, P3, P4, P5] }),
      { type: 'assignRest', playerId: P1 },
      { type: 'setRestLocked', playerId: P1, locked: true },
    );
    const next = applyAll(
      base,
      decision({
        pairs: [
          { p1: P1, p2: P2, note: '', fromLocked: false },
          { p1: P3, p2: P4, note: '', fromLocked: false },
        ],
        restPlayerId: P5,
      }),
    );
    expect(next).toMatchObject({ restPlayerId: P1, restLocked: true, pairs: [PAIR_B] });
  });

  test('計算の間に参加者から外れた選手を含む結果は捨てる', () => {
    const base = applyAll(BASE, { type: 'setParticipant', playerId: P1, on: false });
    expect(applyAll(base, decision()).pairs).toEqual([draftPair(P2, P5), draftPair(P4, P6)]);
  });

  test('計算の間に固定が外された団体戦のペアは，団体戦の所属を保つ', () => {
    const base = applyAll(BASE, { type: 'createTeamGroup', group: G1, pairs: [ref(PAIR_A)] });
    const next = applyAll(base, decision({ pairs: [{ ...ref(PAIR_A), note: '', fromLocked: true }] }));
    expect(next.pairs).toEqual([{ ...PAIR_A, teamGroupId: G1.id }]);
    expect(next.teamGroups).toEqual([G1]);
  });
});

test('選手一覧にいない選手・参加者でない選手どうしのペアは作らない', () => {
  expect(apply(BASE, { type: 'createPair', playerIds: [P7, P8] })).toBeNull();
  expect(apply(BASE, { type: 'setParticipant', playerId: pid(99), on: true })).toBe(BASE);
});

/** 仕様: 参加者をまとめて変える前に，消えるペアの組数を示して確認する */
describe('countLostPairs', () => {
  const count = (draft: DraftState, action: DraftAction) => countLostPairs(draft, action, PLAYERS);

  test.each<{ label: string; action: DraftAction; expected: number }>([
    { label: '全解除は全部のペア', action: { type: 'clearParticipants' }, expected: 3 },
    { label: '1 人外すとその人のペア', action: { type: 'setParticipant', playerId: P1, on: false }, expected: 1 },
    {
      label: '時間帯の適用は，片方でも外れるペア（両方残るペアは数えない）',
      action: { type: 'applyAttendanceSlot', choiceId: pid(101), playerIds: [P1, P2, P3, P7] },
      expected: 2,
    },
    { label: '参加者を加えるだけなら 0', action: { type: 'addParticipants', playerIds: [P7, P8] }, expected: 0 },
    { label: '「使わない」は 0', action: { type: 'setAttendanceChoice', choiceId: null }, expected: 0 },
  ])('$label', ({ action, expected }) => {
    expect(count(BASE, action)).toBe(expected);
  });

  test('左右の入れ替え・固定・団体戦への追加だけのペアは，消えたと数えない', () => {
    expect(count(BASE, { type: 'setPairSides', p1: P2, p2: P1 })).toBe(0);
    expect(count(BASE, { type: 'setPairLocked', pair: ref(PAIR_A), locked: true })).toBe(0);
    expect(count(BASE, { type: 'createTeamGroup', group: G1, pairs: [ref(PAIR_A)] })).toBe(0);
  });

  test('組み替えて相手が変わったペアは，組数が同じでも消えたと数える', () => {
    expect(count(BASE, { type: 'swapPlayers', a: P1, b: P3, partners: { a: P2, b: P4 } })).toBe(2);
  });

  test('固定したペアも数える', () => {
    const locked = applyAll(BASE, { type: 'setPairLocked', pair: ref(PAIR_A), locked: true });
    expect(count(locked, { type: 'clearParticipants' })).toBe(3);
  });

  test('読み直した出欠は，選ばれている時間帯の参加者で数える', () => {
    const refresh: DraftAction = {
      type: 'refreshAttendanceSlots',
      slots: [
        { choiceId: pid(101), playerIds: [P1, P2] },
        { choiceId: pid(102), playerIds: [] },
      ],
    };
    expect(count({ ...BASE, attendanceChoiceId: pid(101) }, refresh)).toBe(2);
    expect(count({ ...BASE, attendanceChoiceId: pid(102) }, refresh)).toBe(3);
    expect(count(BASE, refresh)).toBe(0);
  });

  test('適用できない操作・ペアの無い下書きは 0', () => {
    expect(count(BASE, { type: 'createPair', playerIds: [P7, P8] })).toBe(0);
    expect(count(draftOf({ participantIds: [P1, P2] }), { type: 'clearParticipants' })).toBe(0);
  });
});

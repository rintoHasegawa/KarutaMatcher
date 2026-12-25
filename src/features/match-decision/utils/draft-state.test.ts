// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  MATCH_DRAFT_MAX_NOTE_LENGTH,
  MATCH_DRAFT_MAX_PAIRS,
  MATCH_DRAFT_MAX_PARTICIPANTS,
} from '@/constants/match-draft';
import { draftOf, draftPair, draftPlayer, pid } from '@/test-utils/match-draft';

import {
  currentDraft,
  dehydrateDraft,
  draftAfterCommit,
  emptyDraft,
  hydrateDraft,
  isSameDraft,
  latestDate,
  normalizeDraft,
  parseDraft,
  unmatchedPlayerIds,
  type DraftState,
} from './draft-state';
import { toMatchPlayer } from './types';

const [P1, P2, P3, P4, P5, P6, P7] = [1, 2, 3, 4, 5, 6, 7].map(pid);
const G1 = { id: pid(201), team1Name: '東京', team2Name: '大阪' };
const G2 = { id: pid(202), team1Name: '京都', team2Name: '奈良' };
const PLAYERS = [1, 2, 3, 4, 5, 6, 7].map((n) => toMatchPlayer(draftPlayer(n, { rank: n % 2 ? 'A' : 'C' })));
const ALL = new Set(PLAYERS.map((p) => p.id));

/** すべての項目を使った下書き（7 人．固定は 2 組目だけ） */
const FULL: DraftState = {
  v: 1,
  participantIds: [P1, P2, P3, P4, P5, P6, P7],
  attendanceChoiceId: pid(101),
  pairs: [
    draftPair(P1, P2, { note: 'メモ' }),
    draftPair(P3, P4, { locked: true, teamGroupId: G1.id }),
    draftPair(P5, P6),
  ],
  restPlayerId: P7,
  restLocked: true,
  preferences: { [P1]: 'stronger', [P2]: 'rest' },
  teamGroups: [G1],
  referencePeriod: { type: 'recent_days', days: 30 },
  previousPairing: [{ p1: P1, p2: P3 }],
};

describe('normalizeDraft', () => {
  test('食い違いの無い下書きは変えない', () => {
    expect(normalizeDraft(FULL, ALL)).toEqual(FULL);
  });

  test('削除された選手の参加・ペア・希望を落とす．後ろのペアの固定はずれず，偶数になったら休みも外す', () => {
    const result = normalizeDraft(FULL, new Set([P2, P3, P4, P5, P6, P7]));

    expect(result.participantIds).toEqual([P2, P3, P4, P5, P6, P7]);
    expect(result.pairs).toEqual([FULL.pairs[1], FULL.pairs[2]]);
    expect(result.preferences).toEqual({ [P2]: 'rest' });
    expect(result).toMatchObject({ restPlayerId: null, restLocked: false });
  });

  test('参加者から外れた選手を含むペアと，ペアが無くなった団体戦を落とす', () => {
    const result = normalizeDraft({ ...FULL, participantIds: [P1, P2, P3, P5, P6] }, ALL);

    expect(result.pairs).toEqual([FULL.pairs[0], FULL.pairs[2]]);
    expect(result.teamGroups).toEqual([]);
    expect(unmatchedPlayerIds(result)).toEqual([P3]);
  });

  test('参加者から外れた選手の対戦希望を落とし，残る選手の希望は残す', () => {
    const participantIds = FULL.participantIds.filter((id) => id !== P1);
    expect(normalizeDraft({ ...FULL, participantIds }, ALL).preferences).toEqual({ [P2]: 'rest' });
  });

  test('同じ選手が 2 回出てくるペア（後のほう）・自分どうしのペア・重複した参加者を落とす', () => {
    const result = normalizeDraft(
      draftOf({
        participantIds: [P1, P2, P2, P3, P4],
        pairs: [draftPair(P1, P2), draftPair(P2, P3), draftPair(P4, P4)],
      }),
      ALL,
    );
    expect(result.participantIds).toEqual([P1, P2, P3, P4]);
    expect(result.pairs).toEqual([draftPair(P1, P2)]);
  });

  test.each([
    { label: '参加者でない', participantIds: [P1, P2, P3], restPlayerId: P4 },
    { label: 'ペアに入っている', participantIds: [P1, P2, P3], restPlayerId: P1 },
    { label: '参加者が偶数', participantIds: [P1, P2, P3, P4], restPlayerId: P3 },
  ])('休みにできない選手なら休みも固定も外す（$label）', ({ participantIds, restPlayerId }) => {
    const result = normalizeDraft(
      draftOf({ participantIds, pairs: [draftPair(P1, P2)], restPlayerId, restLocked: true }),
      ALL,
    );
    expect(result).toMatchObject({ restPlayerId: null, restLocked: false });
  });

  test('ペアが指す団体戦が無ければ個人戦にする', () => {
    const result = normalizeDraft(
      draftOf({ participantIds: [P1, P2], pairs: [draftPair(P1, P2, { teamGroupId: G2.id })], teamGroups: [G1] }),
      ALL,
    );
    expect(result.pairs).toEqual([draftPair(P1, P2)]);
    expect(result.teamGroups).toEqual([]);
  });
});

describe('hydrateDraft / dehydrateDraft', () => {
  test('画面の状態にして戻すと元の下書きと一致する', () => {
    expect(dehydrateDraft(hydrateDraft(FULL, PLAYERS), FULL.attendanceChoiceId)).toEqual(FULL);
    expect(dehydrateDraft(hydrateDraft(emptyDraft(), PLAYERS), null)).toEqual(emptyDraft());
  });

  test('選手の実体・級差は今の選手一覧から引き，固定は添字にする', () => {
    const state = hydrateDraft(FULL, PLAYERS);

    expect(state.decidedPairs[0]).toMatchObject({ player1: PLAYERS[0], player2: PLAYERS[1], rankDiff: 2 });
    expect([...state.lockedIndices]).toEqual([1]);
    expect(state.restPlayer).toBe(PLAYERS[6]);
  });
});

describe('parseDraft', () => {
  test('保存した下書きをそのまま読める', () => {
    expect(parseDraft(JSON.parse(JSON.stringify(FULL)))).toEqual({ ok: true, draft: FULL });
  });

  test.each([
    ['null', null],
    ['空のオブジェクト', {}],
    ['配列', []],
    ['選手 ID が UUID でない', { ...FULL, participantIds: ['p1'] }],
    ['知らない対戦希望', { ...FULL, preferences: { [P1]: 'unknown' } }],
    ['空のチーム名', { ...FULL, teamGroups: [{ ...G1, team1Name: '' }] }],
    ['前後に空白のあるチーム名', { ...FULL, teamGroups: [{ ...G1, team1Name: ' 東京' }] }],
    ['項目が足りない', { ...FULL, pairs: undefined }],
    ['v が数値でない', { ...FULL, v: '2' }],
  ])('壊れた値（%s）は invalid', (_label, value) => {
    expect(parseDraft(value)).toEqual({ ok: false, reason: 'invalid' });
  });

  test('知らない新しい v は unsupported（上書きしてはいけない）', () => {
    expect(parseDraft({ v: 2, somethingNew: true })).toEqual({ ok: false, reason: 'unsupported' });
  });

  const ids = (n: number) => Array.from({ length: n }, (_, i) => pid(i + 1));
  const pairs = (n: number, note = '') => Array.from({ length: n }, (_, i) => draftPair(pid(i * 2 + 1), pid(i * 2 + 2), { note }));

  test.each([
    ['参加者', { participantIds: ids(MATCH_DRAFT_MAX_PARTICIPANTS) }, { participantIds: ids(MATCH_DRAFT_MAX_PARTICIPANTS + 1) }],
    ['ペア', { pairs: pairs(MATCH_DRAFT_MAX_PAIRS) }, { pairs: pairs(MATCH_DRAFT_MAX_PAIRS + 1) }],
    [
      'メモの長さ',
      { pairs: pairs(1, 'あ'.repeat(MATCH_DRAFT_MAX_NOTE_LENGTH)) },
      { pairs: pairs(1, 'あ'.repeat(MATCH_DRAFT_MAX_NOTE_LENGTH + 1)) },
    ],
  ] as [string, Partial<DraftState>, Partial<DraftState>][])('%sは上限ちょうどまで受け付ける', (_label, max, over) => {
    expect(parseDraft(draftOf(max)).ok).toBe(true);
    expect(parseDraft(draftOf(over))).toEqual({ ok: false, reason: 'invalid' });
  });

  test('参加者・ペア・団体戦・希望・メモをすべて上限にしても DB の上限（200,000 バイト）に収まる', () => {
    const participantIds = ids(MATCH_DRAFT_MAX_PARTICIPANTS);
    const teamGroups = Array.from({ length: MATCH_DRAFT_MAX_PAIRS }, (_, i) => ({
      id: pid(1000 + i),
      team1Name: '東京',
      team2Name: '大阪',
    }));
    const draft = draftOf({
      participantIds,
      pairs: pairs(MATCH_DRAFT_MAX_PAIRS, 'a'.repeat(MATCH_DRAFT_MAX_NOTE_LENGTH)).map((p, i) => ({
        ...p,
        teamGroupId: teamGroups[i].id,
      })),
      preferences: Object.fromEntries(participantIds.map((id) => [id, 'stronger' as const])),
      teamGroups,
      previousPairing: pairs(MATCH_DRAFT_MAX_PAIRS).map(({ p1, p2 }) => ({ p1, p2 })),
    });
    expect(parseDraft(draft).ok).toBe(true);
    expect(new TextEncoder().encode(JSON.stringify(draft)).length).toBeLessThan(200_000);
  });
});

test('draftAfterCommit は参加者・時間帯・参照期間を残し，確定した組み合わせを直前の案にして，ほかを空にする', () => {
  expect(draftAfterCommit(FULL)).toEqual(
    draftOf({
      participantIds: FULL.participantIds,
      attendanceChoiceId: FULL.attendanceChoiceId,
      referencePeriod: FULL.referencePeriod,
      previousPairing: FULL.pairs.map(({ p1, p2 }) => ({ p1, p2 })),
    }),
  );
});

test('isSameDraft はキーの並び（jsonb で変わる）を無視し，中身の違いは見分ける', () => {
  const reordered = Object.fromEntries(Object.entries(FULL).reverse()) as DraftState;
  reordered.preferences = Object.fromEntries(Object.entries(FULL.preferences).reverse());
  reordered.pairs = FULL.pairs.map((p) => Object.fromEntries(Object.entries(p).reverse()) as DraftState['pairs'][number]);

  expect(isSameDraft(FULL, reordered)).toBe(true);
  expect(isSameDraft(FULL, { ...FULL, restLocked: false })).toBe(false);
  expect(isSameDraft(FULL, { ...FULL, pairs: [{ ...FULL.pairs[0], locked: true }, ...FULL.pairs.slice(1)] })).toBe(false);
});

/** 仕様（SPEC_01「下書きの共有」）: 前の日の下書きは空．ただし最後の操作から 3 時間以内なら続きとして使う */
describe('currentDraft', () => {
  const NOW = Date.parse('2026-12-15T15:30:00Z'); // 日本時間 12/16 0:30
  const TODAY = '2026-12-16';
  const YESTERDAY = '2026-12-15';
  const THREE_HOURS = 3 * 60 * 60 * 1000;
  const ago = (ms: number) => new Date(NOW - ms).toISOString();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    { label: '今日の下書きは，最後の操作が古くても続き', date: TODAY, updatedAt: ago(THREE_HOURS * 5), today: TODAY },
    { label: '前の日でも，最後の操作が 3 時間より 1 ミリ秒短ければ続き', date: YESTERDAY, updatedAt: ago(THREE_HOURS - 1), today: TODAY },
    { label: '先の日付の下書きは続き（この端末の時計が遅れている）', date: '2026-12-17', updatedAt: ago(THREE_HOURS * 5), today: TODAY },
    { label: '日付が無ければそのまま', date: null, updatedAt: null, today: TODAY },
    { label: '今日が未確定ならそのまま', date: YESTERDAY, updatedAt: ago(THREE_HOURS * 5), today: null },
  ])('$label', ({ date, updatedAt, today }) => {
    expect(currentDraft({ date, draft: FULL, updatedAt }, today)).toEqual(FULL);
  });

  test.each([
    { label: '最後の操作から 3 時間を 1 ミリ秒過ぎた', date: YESTERDAY, updatedAt: ago(THREE_HOURS + 1) },
    { label: '最後の操作の時刻が無い', date: YESTERDAY, updatedAt: null },
    { label: '何日も前（年をまたぐ）', date: '2025-12-31', updatedAt: '2025-12-31T03:00:00Z' },
  ])('前の日の下書きは空: $label', ({ date, updatedAt }) => {
    expect(currentDraft({ date, draft: FULL, updatedAt }, TODAY)).toEqual(emptyDraft());
  });
});

describe('latestDate', () => {
  test.each([
    { label: '下書きが無ければ今日', rowDate: null, expected: '2026-12-16' },
    { label: '前の日なら今日', rowDate: '2026-12-15', expected: '2026-12-16' },
    { label: '同じ日ならその日', rowDate: '2026-12-16', expected: '2026-12-16' },
    { label: '先の日付なら下書きの日付', rowDate: '2027-01-01', expected: '2027-01-01' },
  ])('$label', ({ rowDate, expected }) => {
    expect(latestDate(rowDate, '2026-12-16')).toBe(expected);
  });
});

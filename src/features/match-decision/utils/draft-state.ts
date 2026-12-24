/**
 * 対戦決定の下書き（かるた会ごとに 1 つ．DB の match_drafts.state）の形と変換（純粋関数）．
 * 画面と API（下書きの保存・確定）の両方が使う．画面に見えている内容と保存される内容が
 * 食い違わないよう，どちらも同じ normalizeDraft を通す
 */

import { z } from 'zod';

import {
  DEFAULT_SEARCH_TIME_LIMIT_MS,
  MATCH_PREFERENCE_LABELS,
  REFERENCE_PERIOD_TYPES,
} from '@/constants/match';
import {
  MATCH_DRAFT_CARRY_OVER_MS,
  MATCH_DRAFT_FORMAT_VERSION,
  MATCH_DRAFT_MAX_NOTE_LENGTH,
  MATCH_DRAFT_MAX_PAIRS,
  MATCH_DRAFT_MAX_PARTICIPANTS,
} from '@/constants/match-draft';
import { mapById } from '@/utils/collection';
import { normalizeTeamName } from '@/utils/team-match';
import { isUuid } from '@/utils/uuid';

import type { MatchDecisionState } from '../hooks/use-match-decision';
import { calculateRankDiff } from './scoring';
import type { MatchPair, MatchPlayer, MatchPreference } from './types';

const idSchema = z.string().refine(isUuid);
const pairIdsSchema = z.object({ p1: idSchema, p2: idSchema });

const draftStateSchema = z.object({
  /** 形式の版 */
  v: z.literal(MATCH_DRAFT_FORMAT_VERSION),
  participantIds: z.array(idSchema).max(MATCH_DRAFT_MAX_PARTICIPANTS),
  /** 選んでいる出欠の時間帯（候補 ID） */
  attendanceChoiceId: idSchema.nullable(),
  pairs: z
    .array(
      pairIdsSchema.extend({
        note: z.string().max(MATCH_DRAFT_MAX_NOTE_LENGTH),
        locked: z.boolean(),
        teamGroupId: idSchema.optional(),
      }),
    )
    .max(MATCH_DRAFT_MAX_PAIRS),
  restPlayerId: idSchema.nullable(),
  restLocked: z.boolean(),
  preferences: z
    .record(idSchema, z.enum(Object.keys(MATCH_PREFERENCE_LABELS) as [MatchPreference, ...MatchPreference[]]))
    .refine((prefs) => Object.keys(prefs).length <= MATCH_DRAFT_MAX_PARTICIPANTS),
  teamGroups: z
    .array(
      z.object({
        id: idSchema,
        team1Name: z.string().refine((name) => normalizeTeamName(name) === name),
        team2Name: z.string().refine((name) => normalizeTeamName(name) === name),
      }),
    )
    .max(MATCH_DRAFT_MAX_PAIRS),
  referencePeriod: z.object({
    type: z.enum(REFERENCE_PERIOD_TYPES),
    days: z.number().optional(),
    matches: z.number().optional(),
  }),
  /** 直前の「対戦を決める」・保存した組み合わせ（次に同じ案を出さないために使う） */
  previousPairing: z.array(pairIdsSchema).max(MATCH_DRAFT_MAX_PAIRS).nullable(),
});

/**
 * 下書きの中身．選手は ID だけを持ち，名前・級は表示・確定のときに今の選手一覧から引く
 */
export type DraftState = z.infer<typeof draftStateSchema>;

/** 下書きの中のペア */
export type DraftPair = DraftState['pairs'][number];

/** parseDraft の結果．unsupported は今の画面が知らない新しい形式（上書きしてはいけない） */
export type ParsedDraft =
  | { ok: true; draft: DraftState }
  | { ok: false; reason: 'invalid' | 'unsupported' };

/** 何も決めていない下書き */
export function emptyDraft(): DraftState {
  return {
    v: MATCH_DRAFT_FORMAT_VERSION,
    participantIds: [],
    attendanceChoiceId: null,
    pairs: [],
    restPlayerId: null,
    restLocked: false,
    preferences: {},
    teamGroups: [],
    referencePeriod: { type: REFERENCE_PERIOD_TYPES.ALL },
    previousPairing: null,
  };
}

/** 保存されている値・リクエストの値を下書きとして読む */
export function parseDraft(value: unknown): ParsedDraft {
  const result = draftStateSchema.safeParse(value);
  if (result.success) return { ok: true, draft: result.data };
  const version = value && typeof value === 'object' && 'v' in value ? value.v : undefined;
  const isNewer = typeof version === 'number' && version > MATCH_DRAFT_FORMAT_VERSION;
  return { ok: false, reason: isNewer ? 'unsupported' : 'invalid' };
}

/**
 * 前の日の下書きは空として扱う．ただし最後の操作から間もなければ（日付をまたいだ練習）続きとして扱う．
 * AI 連携の DB 関数 mcp_save_match_draft も同じ判定をするため，変えたら両方を直す
 * @param row - 保存されている下書き（date・updatedAt は下書きが無ければ null）
 * @param today - 今日の日付（YYYY-MM-DD．未確定なら null で，そのまま続きとして扱う）
 */
export function currentDraft(
  row: { date: string | null; draft: DraftState; updatedAt: string | null },
  today: string | null,
): DraftState {
  const { date, draft, updatedAt } = row;
  const isPastDay = today !== null && date !== null && date < today;
  const isRecent = updatedAt !== null && Date.now() - Date.parse(updatedAt) < MATCH_DRAFT_CARRY_OVER_MS;
  return isPastDay && !isRecent ? emptyDraft() : draft;
}

/**
 * 下書きの日付．サーバーの下書きが先の日付なら（この端末の時計が遅れている），
 * 端末どうしで日付を書き換え合わないようそちらを使う
 */
export function latestDate(rowDate: string | null, today: string): string {
  return rowDate !== null && rowDate > today ? rowDate : today;
}

/** 下書きが指している選手の ID（重複あり） */
export function draftPlayerIds(draft: DraftState): string[] {
  return [
    ...draft.participantIds,
    ...draft.pairs.flatMap((pair) => [pair.p1, pair.p2]),
    ...(draft.restPlayerId ? [draft.restPlayerId] : []),
  ];
}

/**
 * 今いる選手・参加者と食い違う内容を落とす．
 * - 参加者: 今いない選手（削除された選手）を除く
 * - ペア: 参加者でない選手を含むもの・同じ選手が 2 回出てくるもの（後のほう）を除く
 * - 休み: 参加者でない・ペアに入っている・参加者が偶数のときは外す
 * - 対戦希望: 参加者でない選手のものを除く
 * - 団体戦: ペアが 1 組も無いものを除く（ペアが指す団体戦が無ければ個人戦にする）
 * @param livePlayers - 今いる選手の ID（has で調べられるもの）
 */
export function normalizeDraft(draft: DraftState, livePlayers: { has: (id: string) => boolean }): DraftState {
  const participants = new Set(draft.participantIds.filter((id) => livePlayers.has(id)));
  const groupIds = new Set(draft.teamGroups.map((g) => g.id));

  const paired = new Set<string>();
  const pairs: DraftPair[] = [];
  for (const { teamGroupId, ...pair } of draft.pairs) {
    if (pair.p1 === pair.p2) continue;
    if (!participants.has(pair.p1) || !participants.has(pair.p2)) continue;
    if (paired.has(pair.p1) || paired.has(pair.p2)) continue;
    paired.add(pair.p1);
    paired.add(pair.p2);
    pairs.push(teamGroupId !== undefined && groupIds.has(teamGroupId) ? { ...pair, teamGroupId } : pair);
  }

  const { restPlayerId } = draft;
  const keepsRest =
    restPlayerId !== null &&
    participants.size % 2 !== 0 &&
    participants.has(restPlayerId) &&
    !paired.has(restPlayerId);
  const usedGroupIds = new Set(pairs.map((pair) => pair.teamGroupId));

  return {
    ...draft,
    participantIds: [...participants],
    pairs,
    restPlayerId: keepsRest ? restPlayerId : null,
    restLocked: keepsRest && draft.restLocked,
    preferences: Object.fromEntries(Object.entries(draft.preferences).filter(([id]) => participants.has(id))),
    teamGroups: draft.teamGroups.filter((g) => usedGroupIds.has(g.id)),
  };
}

/** ペアにも休みにも入っていない参加者の ID（正規化済みの下書きを渡すこと） */
export function unmatchedPlayerIds(draft: DraftState): string[] {
  const placed = new Set(draft.pairs.flatMap((pair) => [pair.p1, pair.p2]));
  if (draft.restPlayerId) placed.add(draft.restPlayerId);
  return draft.participantIds.filter((id) => !placed.has(id));
}

/** 確定した後の下書き．同じ参加者・設定で次の試合を決められるよう，それ以外を空にする */
export function draftAfterCommit(draft: DraftState): DraftState {
  return {
    ...emptyDraft(),
    participantIds: draft.participantIds,
    attendanceChoiceId: draft.attendanceChoiceId,
    referencePeriod: draft.referencePeriod,
    previousPairing: draft.pairs.map(({ p1, p2 }) => ({ p1, p2 })),
  };
}

/**
 * 下書きを画面の状態（選手の実体・添字）にする．今の選手一覧と食い違う内容は落とす．
 * 端末ごとの項目（selection・searchTimeLimit・saving・error）は既定値で返す
 */
export function hydrateDraft(draft: DraftState, players: MatchPlayer[]): MatchDecisionState {
  const playerMap = mapById(players);
  const normalized = normalizeDraft(draft, playerMap);

  const decidedPairs: MatchPair[] = normalized.pairs.map((pair) => {
    // normalizeDraft が今いる選手だけのペアに絞っている
    const player1 = playerMap.get(pair.p1)!;
    const player2 = playerMap.get(pair.p2)!;
    return {
      player1,
      player2,
      rankDiff: calculateRankDiff(player1.rank, player2.rank),
      note: pair.note,
      ...(pair.teamGroupId !== undefined ? { teamGroupId: pair.teamGroupId } : {}),
    };
  });

  return {
    allPlayers: players,
    selectedIds: new Set(normalized.participantIds),
    decidedPairs,
    lockedIndices: new Set(normalized.pairs.flatMap((pair, i) => (pair.locked ? [i] : []))),
    selection: null,
    restPlayer: normalized.restPlayerId ? (playerMap.get(normalized.restPlayerId) ?? null) : null,
    restLocked: normalized.restLocked,
    referencePeriod: normalized.referencePeriod,
    searchTimeLimit: DEFAULT_SEARCH_TIME_LIMIT_MS,
    preferences: new Map(Object.entries(normalized.preferences)),
    saving: false,
    error: null,
    previousPairing:
      normalized.previousPairing?.map(({ p1, p2 }) => ({ player1Id: p1, player2Id: p2 })) ?? null,
    teamGroups: normalized.teamGroups,
  };
}

/**
 * 画面の状態を下書きに戻す（共有しない項目は捨てる）
 * @param attendanceChoiceId - 選んでいる出欠の時間帯（画面の状態には無いため別に渡す）
 */
export function dehydrateDraft(state: MatchDecisionState, attendanceChoiceId: string | null): DraftState {
  return {
    v: MATCH_DRAFT_FORMAT_VERSION,
    participantIds: [...state.selectedIds],
    attendanceChoiceId,
    pairs: state.decidedPairs.map((pair, i) => ({
      p1: pair.player1.id,
      p2: pair.player2.id,
      note: pair.note,
      locked: state.lockedIndices.has(i),
      ...(pair.teamGroupId !== undefined ? { teamGroupId: pair.teamGroupId } : {}),
    })),
    restPlayerId: state.restPlayer?.id ?? null,
    restLocked: state.restLocked,
    preferences: Object.fromEntries(state.preferences),
    teamGroups: state.teamGroups ?? [],
    referencePeriod: state.referencePeriod,
    previousPairing:
      state.previousPairing?.map(({ player1Id, player2Id }) => ({ p1: player1Id, p2: player2Id })) ?? null,
  };
}

/**
 * 2 つの下書きの内容が同じか．
 * jsonb はキーの順序を保たず，サーバーから返る下書きはキーの並びが変わるため，並びに依存しない形で比べる
 */
export function isSameDraft(a: DraftState, b: DraftState): boolean {
  return a === b || canonicalize(a) === canonicalize(b);
}

function canonicalize(draft: DraftState): string {
  const { referencePeriod: period } = draft;
  return JSON.stringify([
    draft.v,
    draft.participantIds,
    draft.attendanceChoiceId,
    draft.pairs.map((p) => [p.p1, p.p2, p.note, p.locked, p.teamGroupId ?? null]),
    draft.restPlayerId,
    draft.restLocked,
    Object.entries(draft.preferences).sort(([idA], [idB]) => (idA < idB ? -1 : 1)),
    draft.teamGroups.map((g) => [g.id, g.team1Name, g.team2Name]),
    [period.type, period.days ?? null, period.matches ?? null],
    draft.previousPairing?.map((p) => [p.p1, p.p2]) ?? null,
  ]);
}

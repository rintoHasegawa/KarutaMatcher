import { FORM_SHARE_TEXT_MAX_LENGTH } from '@/constants/realtime';
import {
  type SharedFormSnapshot,
  type SharedFormStoreOptions,
  type SubmittedEntry,
} from '@/utils/shared-form-store';

import {
  EMPTY_PAIRING,
  isPairingSettled,
  isSameMatch,
  parsePairing,
  rebasePairing,
  resolvePairing,
  type PairingComposition,
} from './pairing-composition';
import type { MatchRaw, ResultEditState } from './types';

// 対戦の編集画面で入力途中の内容を共有する欄（結果は対戦・項目ごと，組み合わせは試合全体で 1 つ）の，名前・検証・保存用の形

const RESULT_KEY_PREFIX = 'result';
export const PAIRING_KEY = 'pairing';

export type ResultField = keyof ResultEditState;
export const RESULT_FIELDS: readonly ResultField[] = ['winnerId', 'cardDiff', 'note'];

/**
 * 結果の欄の名前．選手も含めることで，組み合わせが変わった対戦の入力途中の結果は，別の欄として自動で外れる
 * （前の組み合わせの結果を，新しい組み合わせの結果として保存しないため．左右の入れ替えでは変わらない）
 */
export function resultKey(
  match: Pick<MatchRaw, 'id' | 'player1_id' | 'player2_id'>,
  field: ResultField,
): string {
  return [
    RESULT_KEY_PREFIX,
    match.id,
    [match.player1_id, match.player2_id].sort().join('+'),
    field,
  ].join('|');
}

export function isResultKey(key: string): boolean {
  return key.startsWith(`${RESULT_KEY_PREFIX}|`);
}

export function isPairingKey(key: string): boolean {
  return key === PAIRING_KEY;
}

/** ほかの画面から届いた値の形を確かめる（形が違えば undefined） */
function parseSharedValue(key: string, value: unknown): unknown {
  if (key === PAIRING_KEY) return parsePairing(value);
  const [prefix, , players, field] = key.split('|');
  if (prefix !== RESULT_KEY_PREFIX || !players) return undefined;
  if (field === 'winnerId') {
    return value === null || (typeof value === 'string' && players.split('+').includes(value))
      ? value
      : undefined;
  }
  if (typeof value !== 'string' || value.length > FORM_SHARE_TEXT_MAX_LENGTH) return undefined;
  if (field === 'cardDiff') return /^[0-9]*$/.test(value) ? value : undefined;
  return field === 'note' ? value : undefined;
}

export const SHARED_FORM_OPTIONS: SharedFormStoreOptions = {
  parseValue: parseSharedValue,
  isSettled: (key, value, saved) =>
    key === PAIRING_KEY
      ? isPairingSettled(value as PairingComposition, saved as PairingComposition)
      : value === saved,
  // 追加したペアの ID は，保存して取り直すまで分からない
  isPlainValue: (key) => key !== PAIRING_KEY,
  appliesTo: (key, base, saved) =>
    key !== PAIRING_KEY || isSameMatch(base as PairingComposition, saved as PairingComposition),
  rebaseOnEdit: ({ key, entry, next, saved, base }) =>
    key === PAIRING_KEY && saved !== undefined
      ? rebasePairing(
          entry,
          next as PairingComposition,
          saved as PairingComposition,
          base as PairingComposition,
        )
      : { value: next, base },
};

export function toResultEditState(match: MatchRaw): ResultEditState {
  return {
    winnerId: match.winner_id,
    cardDiff: match.card_diff !== null ? String(match.card_diff) : '',
    note: match.note ?? '',
  };
}

function toCardDiffNumber(value: unknown): number | null {
  return typeof value === 'string' && value !== '' ? parseInt(value, 10) : null;
}

export function readSavedPairing(snapshot: SharedFormSnapshot): PairingComposition {
  return (snapshot.saved.get(PAIRING_KEY) as PairingComposition | undefined) ?? EMPTY_PAIRING;
}

export function readPairing(snapshot: SharedFormSnapshot): PairingComposition {
  return resolvePairing(readSavedPairing(snapshot), snapshot.entries.get(PAIRING_KEY));
}

/** 取得した内容を，欄ごとの保存済みの値にする */
export function toSavedValues(
  matches: readonly MatchRaw[],
  pairing: PairingComposition,
): Map<string, unknown> {
  const savedValues = new Map<string, unknown>();
  for (const m of matches) {
    const state = toResultEditState(m);
    for (const field of RESULT_FIELDS) {
      savedValues.set(resultKey(m, field), state[field]);
    }
  }
  savedValues.set(PAIRING_KEY, pairing);
  return savedValues;
}

/**
 * 保存に出す入力を，結果の保存（PUT /api/matches/results）に渡す変更にする（変えた欄が無い対戦は含めない）
 * @param expectedValue - 欄の，変える前の値を読む
 */
export function toResultChanges(
  matches: readonly MatchRaw[],
  submitted: readonly SubmittedEntry[],
  expectedValue: (key: string) => unknown,
) {
  const values = new Map(submitted.map(({ key, value }) => [key, value]));
  return matches.flatMap((m) => {
    const fields = RESULT_FIELDS.filter((field) => values.has(resultKey(m, field)));
    if (fields.length === 0) return [];
    const pick = (read: (key: string) => unknown) =>
      Object.fromEntries(
        fields.map((field) => {
          const value = read(resultKey(m, field));
          return [field, field === 'cardDiff' ? toCardDiffNumber(value) : value];
        }),
      );
    return [
      {
        id: m.id,
        player1Id: m.player1_id,
        player2Id: m.player2_id,
        set: pick((key) => values.get(key)),
        expected: pick(expectedValue),
      },
    ];
  });
}

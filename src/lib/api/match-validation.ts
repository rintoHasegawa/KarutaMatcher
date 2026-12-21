import { MAX_CARD_DIFF } from '@/constants/match';

/** 枚数差が範囲外のときに API が返すメッセージ（画面の入力検証と同じ文言） */
export const INVALID_CARD_DIFF_MESSAGE = `枚数差は0〜${MAX_CARD_DIFF}の整数で入力してください`;

/**
 * 枚数差が未記録（null）か 0〜MAX_CARD_DIFF の整数かを判定する（画面の入力検証と同じ範囲）。
 * 対戦の作成（POST /api/matches）と結果の更新（PUT /api/matches/[id]）で同じ範囲を使う
 */
export function isValidCardDiff(value: unknown): boolean {
  return value === null || (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_CARD_DIFF);
}

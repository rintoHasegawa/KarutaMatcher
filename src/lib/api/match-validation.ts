import { MAX_CARD_DIFF } from '@/constants/match';
import { INVALID_DATE_MESSAGE, isDateString } from '@/lib/api/request-body';

/** 枚数差が範囲外のときに API が返すメッセージ（画面の入力検証と同じ文言） */
export const INVALID_CARD_DIFF_MESSAGE = `枚数差は0〜${MAX_CARD_DIFF}の整数で入力してください`;

/** 選手の ID の形・所属が正しくないときに API が返すメッセージ */
export const INVALID_PLAYER_MESSAGE = '選手の指定が不正です';

/**
 * 枚数差が未記録（null）か 0〜MAX_CARD_DIFF の整数かを判定する（画面の入力検証と同じ範囲）。
 * 対戦の作成（POST /api/matches）と結果の保存（PUT /api/matches/results・PUT /api/matches/[id]）で同じ範囲を使う
 */
export function isValidCardDiff(value: unknown): boolean {
  return value === null || (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_CARD_DIFF);
}

/** 日付が未指定・文字列でないときに API が返すメッセージ */
export const DATE_REQUIRED_MESSAGE = '日付は必須です';

/** 試合番号が正の整数でないときに API が返すメッセージ */
export const INVALID_MATCH_NO_MESSAGE = '試合番号が不正です';

/** ボディで指定された 1 試合（日付と試合番号） */
export type MatchSlot = { date: string; matchNo: number };

/**
 * ボディの date・matchNo を検証し，1 試合の指定として返す（不正なら API が 400 で返すエラーメッセージ）。
 * 存在しない日付を date 列に渡すと 500 になるため形式と実在を確かめ，
 * matchNo は match_no 列と同じく正の整数だけを受け付ける（0・負数・非整数は .eq('match_no', ...) が空振りして誤成功するため）。
 * 休み（PUT / DELETE /api/match-rests）・団体戦の作成（POST /api/team-matches）・対戦の作成（POST /api/matches）で同じ基準を使う
 */
export function parseMatchSlot(body: Record<string, unknown>): MatchSlot | string {
  const { date, matchNo } = body;
  if (!date || typeof date !== 'string') return DATE_REQUIRED_MESSAGE;
  if (!isDateString(date)) return INVALID_DATE_MESSAGE;
  if (typeof matchNo !== 'number' || !Number.isInteger(matchNo) || matchNo < 1) return INVALID_MATCH_NO_MESSAGE;
  return { date, matchNo };
}

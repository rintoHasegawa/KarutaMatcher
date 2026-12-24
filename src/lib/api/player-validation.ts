import {
  GUEST_ORG_NAME_MAX_LENGTH,
  PLAYER_NAME_KANA_MAX_LENGTH,
  PLAYER_NAME_MAX_LENGTH,
} from '@/constants/player';
import { RANKS, type Rank } from '@/constants/rank';
import { isHiraganaOnly, toHiragana } from '@/utils/kana';

/** 級が RANKS のいずれでもないときに API が返すメッセージ */
export const INVALID_RANK_MESSAGE = '級が不正です';

/** アクティブかどうかの指定が boolean でないときに API が返すメッセージ */
export const INVALID_ACTIVE_MESSAGE = 'アクティブの指定が不正です';

/** ゲストかどうかの指定が boolean でないときに API が返すメッセージ */
export const INVALID_GUEST_MESSAGE = 'ゲストの指定が不正です';

/** 所属かるた会名が文字列でないときに API が返すメッセージ */
export const INVALID_GUEST_ORG_NAME_MESSAGE = '所属かるた会の指定が不正です';

/** 所属かるた会名が長すぎるときに API が返すメッセージ（画面の入力検証と同じ上限） */
export const GUEST_ORG_NAME_TOO_LONG_MESSAGE = `所属かるた会は${GUEST_ORG_NAME_MAX_LENGTH}文字以内で入力してください`;

/**
 * 選手の名前を検証し，前後の空白を除いた値を返す（文字列でない・空は必須エラー）。
 * 更新で名前を省略できるかは呼び出し側で判定する
 */
export function parsePlayerName(value: unknown): { value: string } | { error: string } {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name === '') return { error: '名前は必須です' };
  if (name.length > PLAYER_NAME_MAX_LENGTH) {
    return { error: `名前は${PLAYER_NAME_MAX_LENGTH}文字以内で入力してください` };
  }
  return { value: name };
}

/**
 * 選手のよみを検証し，保存する値（前後の空白を除いたひらがな）を返す（文字列でない・空は必須エラー）。
 * よみはひらがなで保存する．カタカナで送られてきた場合（古い画面・API の直接利用）はひらがなに直してから検証する
 */
export function parsePlayerNameKana(value: unknown): { value: string } | { error: string } {
  const nameKana = typeof value === 'string' ? toHiragana(value.trim()) : '';
  if (nameKana === '') return { error: 'よみは必須です' };
  if (nameKana.length > PLAYER_NAME_KANA_MAX_LENGTH) {
    return { error: `よみは${PLAYER_NAME_KANA_MAX_LENGTH}文字以内で入力してください` };
  }
  if (!isHiraganaOnly(nameKana)) return { error: 'よみはひらがなで入力してください' };
  return { value: nameKana };
}

/**
 * 保存する所属かるた会名を検証し，前後の空白を除いた値（未指定・空は null）を返す。
 * 選手の登録（POST /api/players）と更新（PATCH /api/players/[id]）で同じ規則を使う。
 * 文字列でない値に trim を呼ぶと 500 になるため，型を先に確かめる
 */
export function parseGuestOrgName(value: unknown): { value: string | null } | { error: string } {
  if (value === undefined || value === null) return { value: null };
  if (typeof value !== 'string') return { error: INVALID_GUEST_ORG_NAME_MESSAGE };
  const trimmed = value.trim();
  if (trimmed.length > GUEST_ORG_NAME_MAX_LENGTH) return { error: GUEST_ORG_NAME_TOO_LONG_MESSAGE };
  return { value: trimmed || null };
}

/** 値が RANKS のいずれか（players.rank に保存できる級）かを判定する */
export function isRank(value: unknown): value is Rank {
  return (RANKS as readonly unknown[]).includes(value);
}

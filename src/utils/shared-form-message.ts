import { FORM_SHARE_MAX_FIELDS } from '@/constants/realtime';

/**
 * 編集フォームの入力途中の内容として画面どうしが送り合うもの（番号・入力・終わった番号）の形と，届いた内容の検証．
 * 送る側が自由に書ける内容なので，形・長さ・数・番号の上限を確かめてから使う．状態は shared-form-store が持つ
 */

/** 新旧を決める番号と，送った画面（タブ）の ID */
export type Stamp = { n: number; c: string };

/** 入力途中の 1 つの欄 */
export type SharedEntry = Stamp & {
  value: unknown;
  /** 入力を始めたときの保存済みの値 */
  base: unknown;
  /** 最後に入力した利用者の ID */
  u: string;
  /** 入力したときに見ていた入力（画面ごとに，見た最大の番号） */
  seen: readonly Stamp[];
};

/**
 * 入力の終わり方（saved: 保存された，discarded: 破棄・元に戻した，gone: 対象ごと無くなった）．
 * gone はこの画面が取り直して気付いただけなので，ほかの画面へは送らない．送ると，まだ取り直していない入力した本人が，
 * 保存・破棄されたと受け取り，対象が無くなって入力が消えたことに気付けない
 */
export type TombKind = 'saved' | 'discarded' | 'gone';

/** 欄の，終わった番号（これ以前の入力は復活させない） */
export type Tomb = Stamp & {
  kind: TombKind;
  /** 終わらせた画面が見ていた入力（画面ごとに，見た最大の番号） */
  seen: readonly Stamp[];
};

const ID_MAX_LENGTH = 64;
const KEY_MAX_LENGTH = 300;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= ID_MAX_LENGTH;
}

export function isKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= KEY_MAX_LENGTH;
}

export function readList(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.slice(0, FORM_SHARE_MAX_FIELDS).filter(isRecord) : [];
}

/** @param limit - 受け取る番号の上限 */
export function parseStamp(raw: Record<string, unknown>, limit: number): Stamp | null {
  const { n, c } = raw;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > limit || !isId(c)) return null;
  return { n, c };
}

function readStamps(value: unknown, limit: number): Stamp[] {
  return readList(value).flatMap((item) => parseStamp(item, limit) ?? []);
}

/** 届いた入力を検証する（形が違えば null） */
export function parseEntry(
  raw: Record<string, unknown>,
  limit: number,
  parseValue: (key: string, value: unknown) => unknown,
): { key: string; entry: SharedEntry } | null {
  const stamp = parseStamp(raw, limit);
  const { key, u } = raw;
  if (!stamp || !isKey(key) || !isId(u)) return null;
  const value = parseValue(key, raw.value);
  const base = parseValue(key, raw.base);
  if (value === undefined || base === undefined) return null;
  return { key, entry: { ...stamp, u, value, base, seen: readStamps(raw.seen, limit) } };
}

/** 届いた「終わった番号」を検証する（形が違えば null） */
export function parseCleared(
  raw: Record<string, unknown>,
  limit: number,
): { key: string; tomb: Tomb } | null {
  const stamp = parseStamp(raw, limit);
  const { key, kind } = raw;
  if (!stamp || !isKey(key) || (kind !== 'saved' && kind !== 'discarded')) return null;
  return { key, tomb: { ...stamp, kind, seen: readStamps(raw.seen, limit) } };
}

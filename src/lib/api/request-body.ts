/** ボディが JSON のオブジェクトとして読めないときに API が返すメッセージ */
export const INVALID_BODY_MESSAGE = 'リクエストの形式が不正です';

/** 日付が YYYY-MM-DD の実在する日付でないときに API が返すメッセージ */
export const INVALID_DATE_MESSAGE = '日付の形式が不正です';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 値が JSON のオブジェクトか（null・配列は含まない） */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * リクエストのボディを JSON のオブジェクトとして読む（壊れた JSON・オブジェクトでない値・配列は null）。
 * request.json() の例外で 500 にせず，呼び出し側で入力の誤りとして 400 を返すために使う
 */
export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return isRecord(body) ? body : null;
}

/**
 * 値が YYYY-MM-DD の形の実在する日付かを判定する。
 * date 型の列に 2026-02-31 のような存在しない日付を渡すと Postgres が失敗して 500 になるため，
 * 書き込み・問い合わせの前に弾く
 */
export function isDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

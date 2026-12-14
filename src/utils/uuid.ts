/** UUID の文字列表現（8-4-4-4-12 桁の 16 進数。大文字小文字は問わない） */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 値が UUID の形の文字列かを判定する。
 *
 * uuid 型の列を UUID の形でない文字列で問い合わせると Postgres が
 * `invalid input syntax for type uuid` で失敗する（500 になる）ため、
 * 入力やパスパラメータの ID を DB に渡す前の形式チェックに使う。
 */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

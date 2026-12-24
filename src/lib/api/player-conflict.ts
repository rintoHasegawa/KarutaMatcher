import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database, Tables, TablesUpdate } from '@/types/database';
import { normalizeLegacyNameKana } from '@/utils/kana';

/** 選手の編集画面の欄の名前 → DB の列名 */
const FIELD_COLUMNS = {
  name: 'name',
  nameKana: 'name_kana',
  rank: 'rank',
  gradeOptionId: 'grade_option_id',
  isGuest: 'is_guest',
  isActive: 'is_active',
  guestOrgName: 'guest_org_name',
} as const;
type PlayerField = keyof typeof FIELD_COLUMNS;
const FIELDS = Object.keys(FIELD_COLUMNS) as PlayerField[];

type FieldValue = string | boolean | null;
type FieldValues = Partial<Record<PlayerField, FieldValue>>;
type PlayerRow = Tables<'players'> & { grade_options: { label: string } | null };

/** ほかの保存とすれ違ったときに，読み直してやり直す回数の上限 */
const MAX_ATTEMPTS = 3;

/** 比べられる形に揃える（空欄は null．読みはカタカナだった頃のデータもひらがなで比べる） */
function normalize(field: PlayerField, value: FieldValue): FieldValue {
  if (typeof value !== 'string') return value;
  return (field === 'nameKana' ? normalizeLegacyNameKana(value) : value.trim()) || null;
}

/** ボディの expected（編集を始めたときの値）を検証する（不正なら null） */
export function parseExpectedPlayer(value: unknown): FieldValues | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const expected: FieldValues = {};
  for (const field of FIELDS) {
    const before = raw[field];
    if (before === undefined) continue;
    const isBooleanField = field === 'isGuest' || field === 'isActive';
    if (
      isBooleanField ? typeof before !== 'boolean' : before !== null && typeof before !== 'string'
    )
      return null;
    expected[field] = normalize(field, before as FieldValue);
  }
  return expected;
}

export type UpdatePlayerResult =
  | { kind: 'updated'; data: PlayerRow; before: PlayerRow }
  /** 書く必要が無かった（変えた欄が無い・既に同じ値） */
  | { kind: 'unchanged'; data: PlayerRow }
  /** 変えた欄を，ほかの人が先に別の値で保存していた（欄 → 今の保存済みの値） */
  | { kind: 'conflict'; conflicts: FieldValues }
  | { kind: 'not_found' }
  | { kind: 'error'; error: { message: string } };

/**
 * 編集を始めたときから変えた欄だけを保存する．変えた欄をほかの人が先に別の値で保存していたら，何も書かずに返す．
 * 比較と更新の間にほかの保存が挟まらないよう，読んだときの値を UPDATE の条件に付け，外れたら読み直す
 * @param changes - 検証・整形済みの新しい値（画面の全部の欄．updated_by を含む）
 * @param expected - 編集を始めたときの値（渡していない欄は比べずに保存する）
 */
export async function updatePlayerIfUnchanged(
  supabase: SupabaseClient<Database>,
  { orgId, playerId }: { orgId: string; playerId: string },
  changes: TablesUpdate<'players'>,
  expected: FieldValues,
): Promise<UpdatePlayerResult> {
  const valueOf = (row: TablesUpdate<'players'>, field: PlayerField): FieldValue =>
    normalize(field, row[FIELD_COLUMNS[field]] ?? null);
  const changed = FIELDS.filter(
    (field) =>
      changes[FIELD_COLUMNS[field]] !== undefined &&
      (expected[field] === undefined || valueOf(changes, field) !== expected[field]),
  );
  // 会名だけを変えるときは，その間にゲストでなくなっていないことも確かめる（ゲストでない選手に会名が付くのを防ぐ）
  const compared: PlayerField[] =
    changed.includes('guestOrgName') && !changed.includes('isGuest')
      ? [...changed, 'isGuest']
      : changed;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { data: current, error: readError } = await supabase
      .from('players')
      .select('*, grade_options(label)')
      .eq('id', playerId)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .maybeSingle();
    if (readError) return { kind: 'error', error: readError };
    if (!current) return { kind: 'not_found' };

    const conflicts: FieldValues = {};
    for (const field of compared) {
      const now = valueOf(current, field);
      if (
        expected[field] === undefined ||
        now === expected[field] ||
        now === valueOf(changes, field)
      )
        continue;
      conflicts[field] = now;
    }
    if (Object.keys(conflicts).length > 0) return { kind: 'conflict', conflicts };

    const pending = changed.filter((field) => valueOf(current, field) !== valueOf(changes, field));
    if (pending.length === 0) return { kind: 'unchanged', data: current };

    const update: TablesUpdate<'players'> = {
      updated_by: changes.updated_by,
      ...Object.fromEntries(
        pending.map((field) => [FIELD_COLUMNS[field], changes[FIELD_COLUMNS[field]]]),
      ),
    };
    let query = supabase
      .from('players')
      .update(update)
      .eq('id', playerId)
      .eq('org_id', orgId)
      .is('deleted_at', null);
    for (const field of compared) {
      const column = FIELD_COLUMNS[field];
      const raw = current[column];
      query = raw === null ? query.is(column, null) : query.eq(column, raw);
    }
    const { data, error } = await query.select('*, grade_options(label)').maybeSingle();
    if (error) return { kind: 'error', error };
    if (data) return { kind: 'updated', data, before: current };
  }
  // 読み直すたびに別の保存とすれ違った．どの欄とは言えないが，保存はしていない
  return { kind: 'conflict', conflicts: {} };
}

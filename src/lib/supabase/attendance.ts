import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { ChouseisanFetchError, fetchChouseisanHtml } from '@/lib/chouseisan/fetch';
import { ChouseisanParseError, parseChouseisanHtml, type ChouseisanSheet } from '@/lib/chouseisan/parse';
import type { AttendanceResponseStatus } from '@/types/attendance';
import type { Database, Json } from '@/types/database';
import {
  createAttendanceNameMatcher,
  normalizeAttendanceName,
  type AttendanceMatchPlayer,
  type AttendanceNameMatcher,
} from '@/utils/attendance-name';
import { jstDateKey } from '@/utils/jst-time';

type Client = SupabaseClient<Database>;

/** 調整さんの読み込みの失敗（画面に出すメッセージと HTTP ステータス） */
export type ChouseisanLoadFailure = { ok: false; status: number; message: string };

/**
 * 調整さんの出欠表を取得して読み取る．
 * 失敗は理由ごとに画面向けのメッセージにする（つながらない: 502，出欠表が無い: 404，読み取れない: 502）
 * @param hash - 出欠表のハッシュ
 * @param referenceDate - 年の書かれていない候補の年を決める基準日（YYYY-MM-DD．出欠表を登録した日）
 */
export async function loadChouseisanSheet(
  hash: string,
  referenceDate: string,
): Promise<{ ok: true; sheet: ChouseisanSheet } | ChouseisanLoadFailure> {
  try {
    const html = await fetchChouseisanHtml(hash);
    return { ok: true, sheet: parseChouseisanHtml(html, referenceDate) };
  } catch (error) {
    if (error instanceof ChouseisanFetchError) {
      console.warn('Chouseisan fetch failed:', error.message);
      return error.kind === 'not_found'
        ? { ok: false, status: 404, message: ATTENDANCE_MESSAGES.sourceNotFound }
        : { ok: false, status: 502, message: ATTENDANCE_MESSAGES.fetchFailed };
    }
    if (error instanceof ChouseisanParseError) {
      // 調整さんのページの形が変わったことに気付けるよう，サーバーログには詳細を残す
      console.error('Chouseisan parse failed:', error.message);
      return { ok: false, status: 502, message: ATTENDANCE_MESSAGES.parseFailed };
    }
    throw error;
  }
}

/**
 * 照合の相手（かるた会の削除されていない選手）を読む
 * @param client - 選手を読めるクライアント（かるた会のメンバーの JWT または service role）
 * @param orgId - 対象かるた会
 */
export async function fetchAttendanceMatchPlayers(
  client: Client,
  orgId: string,
): Promise<{ players: AttendanceMatchPlayer[]; error: PostgrestError | null }> {
  const { data, error } = await client
    .from('players')
    .select('id, name, name_kana')
    .eq('org_id', orgId)
    .is('deleted_at', null);
  return { players: data ?? [], error };
}

/**
 * 今の選手で名前の照合関数を作る（選手を読んで createAttendanceNameMatcher に渡す）
 * @param client - 選手を読めるクライアント（かるた会のメンバーの JWT または service role）
 * @param orgId - 対象かるた会
 * @returns 照合関数（選手を読めなかったときは error．このとき match は誰にも当てない）
 */
export async function loadAttendanceNameMatcher(
  client: Client,
  orgId: string,
): Promise<{ match: AttendanceNameMatcher; error: PostgrestError | null }> {
  const { players, error } = await fetchAttendanceMatchPlayers(client, orgId);
  return { match: createAttendanceNameMatcher(players), error };
}

/**
 * 読み取った出欠表で，保存済みの出欠表の候補・回答を置き換える（名前を選手に照合してから保存する）．
 * 出欠表を読み書きする権限はロールで確かめ済みであること（service role のクライアントを渡す）
 * @param admin - service role のクライアント（変更履歴の操作者を付けたもの）
 * @param orgId - 対象かるた会
 * @param sheetId - 出欠表 ID（対象かるた会のもの）
 * @param sheet - 読み取った出欠表
 */
export async function saveAttendanceSnapshot(
  admin: Client,
  orgId: string,
  sheetId: string,
  sheet: ChouseisanSheet,
): Promise<PostgrestError | null> {
  const { match, error } = await loadAttendanceNameMatcher(admin, orgId);
  if (error) return error;

  const choices = sheet.choices.map((c) => ({
    position: c.position,
    label: c.label,
    date: c.date,
    time_label: c.timeLabel,
  }));
  const responses = sheet.respondents.map((r) => {
    const { nameKey, playerId } = match(r.name);
    return {
      source_member_id: r.sourceMemberId,
      position: r.position,
      name: r.name,
      name_key: nameKey,
      comment: r.comment,
      answers: r.answers,
      player_id: playerId,
    };
  });

  const { error: rpcError } = await admin.rpc('apply_attendance_snapshot', {
    p_org_id: orgId,
    p_sheet_id: sheetId,
    p_title: sheet.title,
    p_source_updated_at: sheet.updatedAt,
    p_choices: choices as unknown as Json,
    p_responses: responses as unknown as Json,
  });
  return rpcError;
}

/** 再取り込みする出欠表 */
export type RefreshTarget = { id: string; source_hash: string; created_at: string };

/**
 * 保存済みの出欠表を調整さんから取り込み直す
 * @param admin - service role のクライアント（変更履歴の操作者を付けたもの）
 * @param orgId - 対象かるた会
 * @param target - 出欠表（対象かるた会のもの）
 * @returns 成功なら ok: true．調整さんの読み込み・保存に失敗したときは画面向けのメッセージ
 */
export async function refreshAttendanceSheet(
  admin: Client,
  orgId: string,
  target: RefreshTarget,
): Promise<{ ok: true } | ChouseisanLoadFailure> {
  // 年の推定は登録した日を基準にする（取り込み直すたびに年が変わらないように）
  const loaded = await loadChouseisanSheet(target.source_hash, jstDateKey(target.created_at));
  if (!loaded.ok) return loaded;
  const error = await saveAttendanceSnapshot(admin, orgId, target.id, loaded.sheet);
  if (error) {
    console.error('Failed to save attendance snapshot:', error);
    return { ok: false, status: 500, message: ATTENDANCE_MESSAGES.saveFailed };
  }
  return { ok: true };
}

/** 名前で回答を探すとき，1 回の問い合わせに並べる名前の数（名前は URL に入るため，多いと長すぎて失敗する） */
const REMATCH_NAME_CHUNK_SIZE = 30;

/** 照合し直した回答を同時に書き込む数（まとめて登録で回答が多いとき，1 件ずつではリクエストの制限時間を超えうるため） */
const REMATCH_UPDATE_CONCURRENCY = 10;

/**
 * 指定した名前（正規化して同じもの）の回答を，今の選手で照合し直す（かるた会のすべての出欠表）．
 * 回答の対応づけは取り込み時に決まるため，選手の登録・名前や読みの変更・削除の後にこれを呼んで，
 * 次の取り込みを待たずに当て直す（新しく当たる・削除した選手から外れる・同じ名前の選手が増減して当たり外れが変わる）．
 * 回答は master 以上しか書き換えられない（RLS）ため，選手を操作できるロール（editor 以上）であることを
 * 確かめてから service role のクライアントを渡すこと
 * @param admin - service role のクライアント（変更履歴の操作者を付けたもの）
 * @param orgId - 対象かるた会
 * @param names - 照合し直す名前（選手の変更前後の名前・読み，調整さんの名前）
 * @param playerId - 指定すると，この選手に当たっている回答も照合し直す（名前が変わっていても外せるように）
 */
export async function rematchAttendanceResponses(
  admin: Client,
  orgId: string,
  names: string[],
  playerId?: string,
): Promise<PostgrestError | null> {
  const nameKeys = [...new Set(names.map(normalizeAttendanceName).filter((k) => k !== ''))];
  if (nameKeys.length === 0 && !playerId) return null;
  const { match, error } = await loadAttendanceNameMatcher(admin, orgId);
  if (error) return error;

  const fetches = [];
  for (let i = 0; i < nameKeys.length; i += REMATCH_NAME_CHUNK_SIZE) {
    const chunk = nameKeys.slice(i, i + REMATCH_NAME_CHUNK_SIZE);
    fetches.push(
      admin.from('attendance_responses').select('id, name, player_id').eq('org_id', orgId).in('name_key', chunk),
    );
  }
  if (playerId) {
    fetches.push(
      admin.from('attendance_responses').select('id, name, player_id').eq('org_id', orgId).eq('player_id', playerId),
    );
  }
  const results = await Promise.all(fetches);
  const fetchError = results.find((r) => r.error)?.error;
  if (fetchError) return fetchError;
  const responses = new Map(results.flatMap((r) => r.data ?? []).map((r) => [r.id, r]));

  const changes = [...responses.values()]
    .map((r) => ({ id: r.id, before: r.player_id, matched: match(r.name).playerId }))
    .filter((r) => r.matched !== r.before);
  for (let i = 0; i < changes.length; i += REMATCH_UPDATE_CONCURRENCY) {
    const updates = await Promise.all(
      changes
        .slice(i, i + REMATCH_UPDATE_CONCURRENCY)
        .map(({ id, matched }) =>
          admin.from('attendance_responses').update({ player_id: matched }).eq('id', id).eq('org_id', orgId),
        ),
    );
    const updateError = updates.find((u) => u.error)?.error;
    if (updateError) return updateError;
  }
  return null;
}

/**
 * 回答者と選手の対応の状態を求める（画面の表示用）．
 * 選手に当たっていない回答は，今の選手で照合して「一致する選手がいない」と「同じ名前の選手が複数いる」を分ける
 * （直し方が違うため．前者は「選手として登録」，後者は名前を区別できるように直す）
 * @param playerId - 保存されている対応づけ（取り込み時の照合結果）
 * @param name - 回答者の名前
 * @param match - 今の選手で作った照合関数
 */
export function attendanceResponseStatus(
  playerId: string | null,
  name: string,
  match: AttendanceNameMatcher,
): AttendanceResponseStatus {
  if (playerId) return 'matched';
  return match(name).status === 'ambiguous' ? 'ambiguous' : 'unmatched';
}

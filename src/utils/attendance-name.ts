import { ATTENDANCE_NAME_MAX_LENGTH, FROM_ATTENDANCE_PARAM, FROM_ATTENDANCE_VALUE, RETURN_TO_PARAM } from '@/constants/attendance';
import { orgPath } from '@/constants/org';
import { toHiragana } from '@/utils/kana';
import { truncateText } from '@/utils/truncate-text';

/** 名前の区切りとして読み飛ばす文字（空白類・中黒等） */
const NAME_SEPARATORS = /[\s・･.,，、_\-‐－―]/g;

/**
 * 調整さんの名前・選手の名前を照合用に正規化する．
 * 全角半角（NFKC）・空白や中黒の有無・カタカナとひらがな・英字の大文字小文字の違いを吸収する
 * （例: 「山田　太郎」「山田太郎」→「山田太郎」，「ヤマダ タロウ」→「やまだたろう」）．
 * @param name - 名前
 * @returns 照合用の文字列（空白だけの名前は空文字）
 */
export function normalizeAttendanceName(name: string): string {
  const key = toHiragana(name.normalize('NFKC').replace(NAME_SEPARATORS, '')).toLowerCase();
  return truncateText(key, ATTENDANCE_NAME_MAX_LENGTH);
}

/** 照合の相手になる選手 */
export type AttendanceMatchPlayer = { id: string; name: string; name_kana: string };

/**
 * 照合の結果．
 * - matched: 選手の名前または読みと一致した（1 人だけ）
 * - ambiguous: 一致する選手が複数いた（同姓同名等．どちらか決められないので当てない）
 * - unmatched: 一致する選手がいない
 */
export type AttendanceMatchStatus = 'matched' | 'ambiguous' | 'unmatched';

/** 名前 → 照合結果の関数（createAttendanceNameMatcher で作る） */
export type AttendanceNameMatcher = (name: string) => {
  nameKey: string;
  playerId: string | null;
  status: AttendanceMatchStatus;
};

/**
 * 名前 → 選手の照合関数を作る（多数の名前を照合するときに選手側の正規化を 1 回で済ませる）．
 * 選手のフルネーム・読みとの（正規化した）完全一致だけで当てる．部分一致は誤って別の人を参加者にしうるため使わない．
 * 手で選んだ対応を覚えて当てることもしない（同じ名前の人が月によって同じ人とは限らないため）
 * @param players - 照合の相手（対象かるた会の削除されていない選手）
 * @returns 名前から照合結果を返す関数
 */
export function createAttendanceNameMatcher(players: AttendanceMatchPlayer[]): AttendanceNameMatcher {
  const byKey = new Map<string, Set<string>>();
  const add = (key: string, id: string) => {
    if (!key) return;
    const ids = byKey.get(key) ?? new Set<string>();
    ids.add(id);
    byKey.set(key, ids);
  };
  for (const p of players) {
    add(normalizeAttendanceName(p.name), p.id);
    add(normalizeAttendanceName(p.name_kana), p.id);
  }

  return (name) => {
    const nameKey = normalizeAttendanceName(name);
    const ids = byKey.get(nameKey);
    if (!ids || ids.size === 0) return { nameKey, playerId: null, status: 'unmatched' };
    if (ids.size > 1) return { nameKey, playerId: null, status: 'ambiguous' };
    return { nameKey, playerId: [...ids][0], status: 'matched' };
  };
}

/**
 * 調整さんの名前で選手を登録する画面（選手登録）へのパスを作る．
 * 名前は URL に入れない（移る直前に saveAttendanceRegisterName で渡す）
 * @param orgId - アクティブなかるた会 ID
 * @param returnTo - 登録・キャンセルの後に戻る画面（かるた会の中のパス）
 */
export function newPlayerFromAttendancePath(orgId: string, returnTo: string): string {
  const query = new URLSearchParams({ [FROM_ATTENDANCE_PARAM]: FROM_ATTENDANCE_VALUE, [RETURN_TO_PARAM]: returnTo });
  return orgPath(orgId, `/players/new?${query.toString()}`);
}

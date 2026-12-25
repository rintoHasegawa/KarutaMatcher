import { ATTENDANCE_NAME_MAX_LENGTH, ATTENDANCE_REGISTER_NAME_STORAGE_KEY } from '@/constants/attendance';

/**
 * 選手登録へ移る直前に，一致する選手がいなかった調整さんの名前を保存する．
 * URL に入れるとサーバーのアクセスログやブラウザの履歴に名前が残るため，同じタブの中だけで渡す（Issue #402）
 */
export function saveAttendanceRegisterName(name: string): void {
  sessionStorage.setItem(ATTENDANCE_REGISTER_NAME_STORAGE_KEY, name);
}

/**
 * 保存した名前を読む（消さない．登録画面を再読み込みしても名前が入ったままにするため）
 * @returns 前後の空白を除いた名前．無い・空白だけ・長すぎるときは null
 */
export function readAttendanceRegisterName(): string | null {
  const name = sessionStorage.getItem(ATTENDANCE_REGISTER_NAME_STORAGE_KEY)?.trim() ?? '';
  return name && name.length <= ATTENDANCE_NAME_MAX_LENGTH ? name : null;
}

/** 登録・キャンセルで用が済んだ名前を消す */
export function clearAttendanceRegisterName(): void {
  sessionStorage.removeItem(ATTENDANCE_REGISTER_NAME_STORAGE_KEY);
}

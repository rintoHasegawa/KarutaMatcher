/**
 * 以前の版が使っていたキー（今は読まない）．
 * 下書きを共有する前（Issue #257 より前）の途中の状態と，設定をなくした探索時間（Issue #390 より前）
 */
const LEGACY_STORAGE_KEYS = [
  'matchDecisionState',
  'selectedParticipantIds',
  'selectedAttendanceChoiceId',
  'matchSearchTimeLimit',
];

/** 以前の版が残した途中の状態・設定を消す */
export function removeLegacySession(): void {
  for (const key of LEGACY_STORAGE_KEYS) sessionStorage.removeItem(key);
}

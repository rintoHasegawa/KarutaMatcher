import { DEFAULT_SEARCH_TIME_LIMIT_MS, SEARCH_TIME_OPTIONS } from '@/constants/match';

/**
 * 探索時間を保存する sessionStorage のキー．
 * 決めかけの内容は下書き（DB）で共有するが，探索時間は端末の性能と待てる時間の好みなので端末ごとに持つ
 */
export const SEARCH_TIME_LIMIT_STORAGE_KEY = 'matchSearchTimeLimit';

/** 下書きを共有する前（Issue #257 より前）に，途中の状態を保存していたキー（今は読まない） */
const LEGACY_STORAGE_KEYS = ['matchDecisionState', 'selectedParticipantIds', 'selectedAttendanceChoiceId'];

/** 保存されている探索時間を読む（無い・選択肢に無い値なら既定値） */
export function loadSearchTimeLimit(): number {
  if (typeof window === 'undefined') return DEFAULT_SEARCH_TIME_LIMIT_MS;
  const stored = Number(sessionStorage.getItem(SEARCH_TIME_LIMIT_STORAGE_KEY));
  return SEARCH_TIME_OPTIONS.find((option) => option.value === stored)?.value ?? DEFAULT_SEARCH_TIME_LIMIT_MS;
}

/** 探索時間を保存する */
export function saveSearchTimeLimit(ms: number): void {
  sessionStorage.setItem(SEARCH_TIME_LIMIT_STORAGE_KEY, String(ms));
}

/** 以前の版が残した途中の状態を消す */
export function removeLegacySession(): void {
  for (const key of LEGACY_STORAGE_KEYS) sessionStorage.removeItem(key);
}

/** 絞り込みを保存する場所（この端末のブラウザの中だけ．サーバーには送らない） */
const STORAGE_KEY = 'karuta-personal:filter';

/** まだブラウザで読んでいない（サーバーでの描画と，その直後）ことを表す値 */
export const FILTER_NOT_READ = undefined;

const listeners = new Set<() => void>();
/** 保存できない設定のブラウザでも，開いている間は選択を保つための控え */
let current: string | null | typeof FILTER_NOT_READ = FILTER_NOT_READ;

/** 保存した絞り込みを読む（ブラウザでだけ呼ぶ） */
export function readStoredFilter(): string | null {
  if (current === FILTER_NOT_READ) {
    try {
      current = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      current = null;
    }
  }
  return current;
}

/** 絞り込みを保存する（null は消す） */
export function writeStoredFilter(value: string | null): void {
  current = value;
  try {
    if (value === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, value);
  } catch (error) {
    console.warn('Failed to store the filter:', error);
  }
  listeners.forEach((listener) => listener());
}

/** 絞り込みの変更を受け取る */
export function subscribeStoredFilter(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

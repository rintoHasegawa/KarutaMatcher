import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

/** ページを開き直したのと同じ状態にする（モジュールの中の控えを消す） */
async function openPage() {
  vi.resetModules();
  return import('./filter-storage');
}

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('絞り込みの保存', () => {
  test('保存していなければ null', async () => {
    expect((await openPage()).readStoredFilter()).toBeNull();
  });

  test('保存した値を，開き直した後も読める', async () => {
    (await openPage()).writeStoredFilter('保存した値');
    expect((await openPage()).readStoredFilter()).toBe('保存した値');
  });

  test('null を書くと，端末にも残らない', async () => {
    const page = await openPage();
    page.writeStoredFilter('保存した値');
    page.writeStoredFilter(null);

    expect(page.readStoredFilter()).toBeNull();
    expect(window.localStorage).toHaveLength(0);
    expect((await openPage()).readStoredFilter()).toBeNull();
  });

  test('変更を知らせ，登録を解いた後は知らせない', async () => {
    const page = await openPage();
    const listener = vi.fn();
    const unsubscribe = page.subscribeStoredFilter(listener);

    page.writeStoredFilter('a');
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    page.writeStoredFilter('b');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('保存できない設定のブラウザでも例外を投げず，開いている間は選択を保つ', async () => {
    const denied = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(denied);
    const page = await openPage();

    expect(page.readStoredFilter()).toBeNull();
    page.writeStoredFilter('a');
    expect(page.readStoredFilter()).toBe('a');
    page.writeStoredFilter(null);
    expect(page.readStoredFilter()).toBeNull();
  });
});

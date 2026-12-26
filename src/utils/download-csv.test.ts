import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { downloadCsv } from './download-csv';

function readBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe('downloadCsv', () => {
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:test');
  const revokeObjectURL = vi.fn();
  /** click された時点のリンクの状態 */
  let clicked: { href: string; download: string; connected: boolean; revoked: boolean }[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    clicked = [];
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({
        href: this.href,
        download: this.download,
        connected: this.isConnected,
        revoked: revokeObjectURL.mock.calls.length > 0,
      });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  });

  test('指定した名前で保存を始め，後始末をする', () => {
    downloadCsv('対戦履歴_2026年12月.csv', 'a');

    expect(clicked).toEqual([
      { href: 'blob:test', download: '対戦履歴_2026年12月.csv', connected: true, revoked: false },
    ]);
    expect(document.querySelector('a')).toBeNull();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');
  });

  test('ファイルの中身は BOM を保った UTF-8', async () => {
    downloadCsv('x.csv', '\uFEFFあ\r\n');

    const blob = createObjectURL.mock.calls[0][0];
    expect(blob.type).toMatch(/^text\/csv/);
    vi.useRealTimers();
    expect([...(await readBytes(blob))]).toEqual([0xef, 0xbb, 0xbf, 0xe3, 0x81, 0x82, 0x0d, 0x0a]);
  });
});

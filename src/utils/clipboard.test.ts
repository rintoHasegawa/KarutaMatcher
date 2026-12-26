import { afterEach, describe, expect, test, vi } from 'vitest';

import { copyText } from './clipboard';

afterEach(() => vi.unstubAllGlobals());

describe('copyText', () => {
  test('渡した文字列を改行も含めてそのまま書き込み，true を返す', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    await expect(copyText('1 行目\n\n3 行目')).resolves.toBe(true);
    expect(writeText.mock.calls).toEqual([['1 行目\n\n3 行目']]);
  });

  test('拒否されたら，例外を投げずに false を返す', async () => {
    const writeText = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    await expect(copyText('a')).resolves.toBe(false);
  });

  test('navigator.clipboard が無い環境でも，例外を投げずに false を返す', async () => {
    vi.stubGlobal('navigator', {});

    await expect(copyText('a')).resolves.toBe(false);
  });
});

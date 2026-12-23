// @vitest-environment node
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import { dynamic, GET } from './route';

/**
 * 仕様（SPEC_02「認証不要な公開エンドポイント」/ Issue #189）:
 * /llms.txt は AI 向けのテキストで text/plain; charset=utf-8．
 * 本文は src/features/help/content/guide.md の 1 か所で，ビルド時に静的生成する
 */
const GUIDE_PATH = path.join(process.cwd(), 'src', 'features', 'help', 'content', 'guide.md');

describe('GET /llms.txt', () => {
  test('200 を返す', async () => {
    const res = await GET();

    expect(res.status).toBe(200);
  });

  test('Content-Type が text/plain; charset=utf-8', async () => {
    const res = await GET();

    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });

  test('本文が使い方ガイドの Markdown と一致する', async () => {
    const expected = await readFile(GUIDE_PATH, 'utf-8');

    const res = await GET();

    expect(await res.text()).toBe(expected);
  });

  test('本文が llms.txt の形式（先頭が H1，続いて引用ブロックの要約）になっている', async () => {
    const body = await (await GET()).text();
    const lines = body.split('\n').filter((line) => line.trim() !== '');

    expect(lines[0]).toMatch(/^# \S/);
    expect(lines[1]).toMatch(/^> \S/);
  });

  test('ビルド時に静的生成される（dynamic = force-static）', () => {
    expect(dynamic).toBe('force-static');
  });
});

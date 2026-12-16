import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import { readGuide } from './read-guide';

const GUIDE_PATH = path.join(process.cwd(), 'src', 'features', 'help', 'content', 'guide.md');

describe('readGuide', () => {
  test('src/features/help/content/guide.md の内容をそのまま返す', async () => {
    const expected = await readFile(GUIDE_PATH, 'utf-8');

    expect(await readGuide()).toBe(expected);
  });
});

/**
 * ガイド本文の健全性（SPEC_02: 内容はアプリの使い方だけで，ユーザーのデータは含めない）．
 * 公開ルートで配信されるため，秘密情報・環境依存の値が混入していないことを確かめる
 */
describe('使い方ガイドの本文', () => {
  test('先頭が H1 で始まる', async () => {
    const guide = await readGuide();

    expect(guide.startsWith('# ')).toBe(true);
  });

  test('H1 は 1 つだけ', async () => {
    const guide = await readGuide();
    const h1 = guide.split('\n').filter((line) => /^# /.test(line));

    expect(h1).toHaveLength(1);
  });

  test('UUID（かるた会・選手等の ID）を含まない', async () => {
    const guide = await readGuide();

    expect(guide).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  test('Supabase の URL・キー（JWT）を含まない', async () => {
    const guide = await readGuide();

    expect(guide).not.toMatch(/supabase\.co/);
    expect(guide).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./);
    expect(guide).not.toMatch(/sb_(publishable|secret)_/);
  });
});

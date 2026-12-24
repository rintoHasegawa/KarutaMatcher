// @vitest-environment node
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

/**
 * 「ログインする（新規登録）」の手順（Issue #242）．
 * トップページには「ログイン」ボタンだけがあり，「新規登録」ボタンは無いため，
 * 手順 1 は「ログイン」だけを案内する
 */
describe('使い方ガイド「ログインする（新規登録）」', () => {
  async function loginSection(): Promise<string> {
    const guide = await readGuide();
    const start = guide.indexOf('### ログインする（新規登録）');
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = guide.slice(start + 1);
    const next = rest.search(/\n#{1,3} /);
    return next === -1 ? rest : rest.slice(0, next);
  }

  test('手順 1 は「トップページの「ログイン」を押す．」', async () => {
    const section = await loginSection();

    expect(section).toMatch(/^1\. トップページの「ログイン」を押す．$/m);
  });

  test('トップページの「新規登録」ボタンを案内しない', async () => {
    const section = await loginSection();

    expect(section).not.toContain('「新規登録」');
  });
});

/** AI 連携からの対戦の組み合わせ（TECH_01「組み合わせの下書き」） */
describe('使い方ガイド「AI から操作できる？」', () => {
  async function aiSection(): Promise<string> {
    const guide = await readGuide();
    const start = guide.indexOf('### AI から操作できる？');
    expect(start).toBeGreaterThanOrEqual(0);
    return guide.slice(start).split(/\n#{1,3} /)[0];
  }

  test('AI は下書きまでで，確定・保存は人が「対戦決定」の画面ですることを案内する', async () => {
    const section = await aiSection();

    expect(section).toMatch(/AI ができるのは下書きに入れるところまで.*「対戦決定」の画面で内容を確かめ，「確定・保存」を押してください/);
    expect(section).toMatch(/AI からは，対戦の確定・保存，.*はできません/);
    expect(section).not.toMatch(/対戦の組み合わせの作成，/);
  });

  test('置き換えの確認・元に戻せないこと・変更履歴に残らないことを案内する', async () => {
    const section = await aiSection();

    expect(section).toMatch(/決めかけの組み合わせの置き換えは，AI が一度止まって確かめて/);
    expect(section).toMatch(/置き換えた下書きは元に戻せず，団体戦のまとまりも解除されます/);
    expect(section).toMatch(/組み合わせの下書きは変更履歴に残りません/);
  });
});

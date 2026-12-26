// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, test } from 'vitest';

import {
  compareRouteAccess,
  findPublicSecrets,
  hasServerAction,
  importsModule,
  mentions,
  readRouteAccess,
  usesAuthLookup,
  type ExpectedAccess,
} from '@/test-utils/access-guard';

/**
 * 個人アプリのアクセス制御の漏れの検出（規約: .claude/rules/access-control.md．かるた会アプリは src/app/access-guard.test.ts）．
 * ルートを足すと，ここの一覧に書くまで失敗する．
 * 失敗したら，一覧を実装に合わせる前に，SPEC_02「個人アプリの権限モデル」どおりかを確かめる
 */
const ROUTE_ACCESS: Record<string, Record<string, ExpectedAccess>> = {
  '/api/records': {
    GET: {
      access: 'NONE',
      reason:
        'loadPersonalRecords が getLoginState でログインを確かめ，未ログインは 401（api/records/route.test.ts で確認）',
    },
  },
  '/auth/callback': {
    GET: { access: 'NONE', reason: 'ログインの途中で呼ばれる（コードをセッションに交換する）' },
  },
};

const SRC_DIR = path.resolve(import.meta.dirname, '..');
const APP_DIR = path.resolve(SRC_DIR, '..');
const CLUB_SRC_DIR = path.resolve(APP_DIR, '../../src');

const isSource = (file: string) => /\.[cm]?[jt]sx?$/.test(file) && !/\.test\.\w+$/.test(file);

/** 個人アプリのソース（テストを除く）の，src からの相対パス -> 中身 */
const SOURCES = new Map(
  readdirSync(SRC_DIR, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split(path.sep).join('/'))
    .filter(isSource)
    .map((file) => [file, readFileSync(path.join(SRC_DIR, file), 'utf8')]),
);

const filesWhere = (predicate: (source: string) => boolean) =>
  [...SOURCES].filter(([, source]) => predicate(source)).map(([file]) => file);

/** import の書き方から，読み込むファイルの絶対パスを求める（パッケージは null） */
function resolveImport(specifier: string, importer: string): string | null {
  const base = specifier.startsWith('@personal/')
    ? path.join(SRC_DIR, specifier.slice('@personal/'.length))
    : specifier.startsWith('@/')
      ? path.join(CLUB_SRC_DIR, specifier.slice(2))
      : specifier.startsWith('.')
        ? path.resolve(path.dirname(importer), specifier)
        : null;
  if (base === null) return null;
  const candidates = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map(
    (suffix) => `${base}${suffix}`,
  );
  return candidates.find((file) => isSource(file) && existsSync(file)) ?? null;
}

/** 個人アプリから（かるた会アプリの共有のコードも通して）読み込まれるすべてのファイル */
function collectReachableFiles(): Map<string, string> {
  const reached = new Map<string, string>();
  const queue = [...SOURCES.keys()].map((file) => path.join(SRC_DIR, file));
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (reached.has(file)) continue;
    const source = readFileSync(file, 'utf8');
    reached.set(file, source);
    for (const { fileName } of ts.preProcessFile(source).importedFiles) {
      const resolved = resolveImport(fileName, file);
      if (resolved) queue.push(resolved);
    }
  }
  return reached;
}

describe('個人アプリの API ルート', () => {
  test('すべてのルート・メソッドの認証が，一覧と一致する', () => {
    const actual = Object.fromEntries(
      [...SOURCES]
        .filter(([file]) => /^app\/(.+\/)?route\.[jt]sx?$/.test(file))
        .map(([file, source]) => [
          `/${file.split('/').slice(1, -1).join('/')}`,
          readRouteAccess(source),
        ]),
    );
    expect(compareRouteAccess(ROUTE_ACCESS, actual)).toEqual([]);
  });

  test('検査の対象にならない場所にルートを置いていない', () => {
    const found = ['app', 'pages', 'src/pages'].filter((dir) =>
      existsSync(path.join(APP_DIR, dir)),
    );
    expect(found, 'API ルートは src/app に置く').toEqual([]);
  });

  test('サーバーアクション（画面に出さなくても呼べる入口）が無い', () => {
    expect(filesWhere(hasServerAction)).toEqual([]);
  });
});

describe('RLS を通らない経路・ログインの確認方法', () => {
  test('service role のクライアント・キーを，共有のコードを通しても読み込まない', () => {
    const reached = collectReachableFiles();
    // たどれていないと何も見つからずに通ってしまう
    expect([...reached.keys()]).toContain(path.join(CLUB_SRC_DIR, 'lib/auth/login-user.ts'));

    const adminFile = path.join(CLUB_SRC_DIR, 'lib/supabase/admin.ts');
    const found = [...reached].filter(
      ([file, source]) => file === adminFile || mentions(source, 'SERVICE_ROLE'),
    );
    expect(found.map(([file]) => file)).toEqual([]);
    expect(
      filesWhere((source) => importsModule(source, 'app/example.ts', 'lib/supabase/admin')),
    ).toEqual([]);
  });

  test('Supabase Auth のログインの確認を直接使わない', () => {
    expect(filesWhere(usesAuthLookup), 'getLoginState() を使う').toEqual([]);
  });

  test('環境変数に service role キーを置かず，公開の環境変数に秘密の値の名前が無い', () => {
    const configs = ['.env.example', 'next.config.ts'].map((file) =>
      readFileSync(path.join(APP_DIR, file), 'utf8'),
    );
    expect(configs.flatMap((text) => text.match(/^\s*\w*SERVICE_ROLE\w*\s*=/gm) ?? [])).toEqual([]);
    expect([...SOURCES.values(), ...configs].flatMap(findPublicSecrets)).toEqual([]);
  });
});

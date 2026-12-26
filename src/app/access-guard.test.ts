// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import { MANAGE_ROLES, ORG_SETTINGS_ROLES, WRITE_ROLES } from '@/lib/auth/roles';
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
 * アクセス制御の漏れの検出（規約: .claude/rules/access-control.md）。
 * ルートや service role の使用箇所を足すと，ここの一覧に書くまで失敗する。
 * 失敗したら，一覧を実装に合わせる前に，仕様（SPEC_02「権限ごとの操作範囲」）どおりの権限かを確かめる。
 */

const isPublic = (reason: string): ExpectedAccess => ({ access: 'NONE', reason });
const loginOnly = (reason: string): ExpectedAccess => ({ access: 'LOGIN', reason });

const MCP_AUTH = 'AI クライアントの Bearer トークンを verifyMcpAccessToken で確かめる（Cookie は使わない）';
const MCP_METADATA = 'AI クライアントが認可サーバーを知るための公開情報（RFC 9728）';
const ANSWER_TOKEN = 'アカウントの無い人の出欠の回答．回答用 URL のトークンを確かめる';

/** SPEC_02「権限ごとの操作範囲」「認証不要な公開エンドポイント」の表を，ルートごとに書いたもの */
const ROUTE_ACCESS: Record<string, Record<string, ExpectedAccess>> = {
  '/.well-known/oauth-protected-resource': { GET: isPublic(MCP_METADATA), OPTIONS: isPublic(MCP_METADATA) },
  '/.well-known/oauth-protected-resource/api/mcp': { GET: isPublic(MCP_METADATA), OPTIONS: isPublic(MCP_METADATA) },
  '/api/attendance-answer/[token]': { GET: isPublic(ANSWER_TOKEN), POST: isPublic(ANSWER_TOKEN) },
  // 出欠表: 閲覧は全員，取り込み直しは editor 以上，登録・編集・削除・回答の修正・URL の作り直しは master 以上
  '/api/attendance-sheets': { GET: 'ALL_MEMBERS', POST: 'ORG_SETTINGS_ROLES' },
  '/api/attendance-sheets/[id]': {
    GET: 'ALL_MEMBERS',
    PATCH: 'ORG_SETTINGS_ROLES',
    DELETE: 'ORG_SETTINGS_ROLES',
  },
  '/api/attendance-sheets/[id]/answer-link': { POST: 'ORG_SETTINGS_ROLES' },
  '/api/attendance-sheets/[id]/refresh': { POST: 'WRITE_ROLES' },
  '/api/attendance-sheets/[id]/responses/[responseId]': { PUT: 'ORG_SETTINGS_ROLES', DELETE: 'ORG_SETTINGS_ROLES' },
  '/api/attendance-sheets/day': { POST: 'WRITE_ROLES' },
  // 変更履歴: 閲覧は全員，復元（戻す前の確認を含む）は master 以上
  '/api/audit-logs': { GET: 'ALL_MEMBERS' },
  '/api/audit-logs/attention': { GET: 'ALL_MEMBERS' },
  '/api/audit-logs/latest': { POST: 'ALL_MEMBERS' },
  '/api/audit-logs/restore': { POST: 'ORG_SETTINGS_ROLES' },
  '/api/audit-logs/restore/preview': { POST: 'ORG_SETTINGS_ROLES' },
  // 区分の追加・編集・削除・並べ替えは editor 以上，テンプレートの選択・削除は master 以上
  '/api/grade-options': { GET: 'ALL_MEMBERS', POST: 'WRITE_ROLES' },
  '/api/grade-options/[id]': { PATCH: 'WRITE_ROLES', DELETE: 'WRITE_ROLES' },
  '/api/grade-options/reorder': { PUT: 'WRITE_ROLES' },
  '/api/grade-templates': { GET: 'ALL_MEMBERS', DELETE: 'ORG_SETTINGS_ROLES' },
  '/api/grade-templates/apply': { POST: 'ORG_SETTINGS_ROLES' },
  '/api/health': { GET: isPublic('デプロイの反映の確認．コミットと環境名だけを返す') },
  // 対戦: 閲覧は全員，決定・記録（団体戦を含む）は editor 以上
  '/api/match-draft': { GET: 'ALL_MEMBERS', PUT: 'WRITE_ROLES' },
  '/api/match-draft/commit': { POST: 'WRITE_ROLES' },
  '/api/match-rests': { GET: 'ALL_MEMBERS', PUT: 'WRITE_ROLES', DELETE: 'WRITE_ROLES' },
  '/api/matches': { GET: 'ALL_MEMBERS', POST: 'WRITE_ROLES' },
  '/api/matches/[id]': { PUT: 'WRITE_ROLES', DELETE: 'WRITE_ROLES' },
  '/api/matches/lock': { PUT: 'WRITE_ROLES' },
  '/api/matches/next-match-no': { GET: 'ALL_MEMBERS' },
  '/api/matches/pairings': { PUT: 'WRITE_ROLES' },
  '/api/matches/results': { PUT: 'WRITE_ROLES' },
  '/api/matches/shift': { PUT: 'WRITE_ROLES' },
  '/api/mcp': { GET: isPublic(MCP_AUTH), POST: isPublic(MCP_AUTH), DELETE: isPublic(MCP_AUTH) },
  // メンバー: メールアドレス・権限を含む一覧と管理は master 以上．全員に見せるのは名前だけ
  '/api/members': { GET: 'MANAGE_ROLES', POST: 'MANAGE_ROLES' },
  '/api/members/[id]': { PATCH: 'MANAGE_ROLES', DELETE: 'MANAGE_ROLES' },
  '/api/members/names': { GET: 'ALL_MEMBERS' },
  '/api/organizations': {
    GET: loginOnly('自分が所属するかるた会の一覧．まだ会を選んでいない画面で使う'),
    POST: loginOnly('かるた会の作成は受け付けず，ログイン済みでも常に 403'),
  },
  // 選手: 閲覧は全員，登録・編集・削除は editor 以上
  '/api/players': { GET: 'ALL_MEMBERS', POST: 'WRITE_ROLES' },
  '/api/players/[id]': { GET: 'ALL_MEMBERS', PATCH: 'WRITE_ROLES', DELETE: 'WRITE_ROLES' },
  '/api/sort-settings': { GET: 'ALL_MEMBERS', PATCH: 'ORG_SETTINGS_ROLES' },
  '/api/statistics': { GET: 'ALL_MEMBERS' },
  '/api/team-matches': { GET: 'ALL_MEMBERS', POST: 'WRITE_ROLES' },
  '/api/team-matches/[id]': { PUT: 'WRITE_ROLES', DELETE: 'WRITE_ROLES' },
  '/auth/callback': { GET: isPublic('ログインの途中で呼ばれる（コードをセッションに交換する）') },
  '/llms.txt': { GET: isPublic('使い方ガイドの本文．利用者のデータを含まない') },
  '/oauth/consent/decision': { POST: loginOnly('AI 連携の許可・拒否．かるた会ではなく本人の連携を決める') },
};

/** service role（RLS を通らない）のクライアントを使うファイル -> 利用者の権限では足りない理由 */
const ADMIN_CLIENT_FILES: Record<string, string> = {
  'app/a/[token]/page.tsx': '回答用ページ．ログインしない人に，トークンの出欠表だけを見せる',
  'app/api/attendance-answer/[token]/route.ts': 'ログインしない回答．トークンの出欠表だけを読み書きする',
  'app/api/attendance-sheets/[id]/refresh/route.ts': '取り込みの DB 関数は service_role だけが実行できる',
  'app/api/attendance-sheets/[id]/responses/[responseId]/route.ts': '回答の保存の DB 関数は service_role だけが実行できる',
  'app/api/attendance-sheets/[id]/route.ts': '候補の保存の DB 関数は service_role だけが実行できる',
  'app/api/attendance-sheets/day/route.ts': '取り込みの DB 関数は service_role だけが実行できる',
  'app/api/attendance-sheets/route.ts': '取り込み・候補の保存の DB 関数は service_role だけが実行できる',
  'app/api/members/[id]/route.ts': 'memberships は利用者の権限では書けない',
  'app/api/members/route.ts': 'メールアドレスの取得・招待は Auth の管理 API が要る',
  'app/api/players/[id]/route.ts': '名前の変更・削除に合わせた出欠の回答の照合し直し（回答は editor の権限では書けない）',
  'app/api/players/route.ts': '選手の登録に合わせた出欠の回答の照合し直し（回答は editor の権限では書けない）',
  'lib/supabase/member.ts': '選手と結びついていないメンバーの名前（メールアドレスの @ より前）を Auth から引く',
};

/** service role キーを参照してよいファイル */
const SERVICE_ROLE_KEY_FILES: Record<string, string> = {
  'lib/supabase/admin.ts': 'service role のクライアントを作る唯一の場所',
};

/** Supabase Auth のログインの確認を直接使ってよいファイル */
const AUTH_LOOKUP_FILES: Record<string, string> = {
  'lib/auth/login-user.ts': 'AI クライアントのトークンを拒否する共通のログインの確認',
};

/**
 * サーバーアクション（'use server'）のあるファイル。
 * 画面に出さなくても直接呼べる公開の入口なので，足すときは中でロールを確かめ，その内容をここに書く
 */
const SERVER_ACTION_FILES: Record<string, string> = {};

const SRC_DIR = path.resolve(__dirname, '..');
const ROOT_DIR = path.resolve(SRC_DIR, '..');

/** アプリのソース（テストとテスト用の道具を除く）の，src からの相対パス -> 中身 */
const SOURCES = new Map(
  readdirSync(SRC_DIR, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => /\.[cm]?[jt]sx?$/.test(file) && !/\.test\.\w+$/.test(file) && !file.startsWith('test-utils/'))
    .map((file) => [file, readFileSync(path.join(SRC_DIR, file), 'utf8')]),
);

function filesWhere(predicate: (source: string, file: string) => boolean): string[] {
  return [...SOURCES].filter(([file, source]) => predicate(source, file)).map(([file]) => file).sort();
}

function expectOnlyListed(files: string[], allowed: Record<string, string>, message: string) {
  expect(files, message).toEqual(Object.keys(allowed).sort());
}

describe('API ルートのロール', () => {
  test('すべてのルート・メソッドの認証が，仕様から書いた一覧と一致する', () => {
    const actual = Object.fromEntries(
      [...SOURCES]
        .filter(([file]) => /^app\/(.+\/)?route\.[jt]sx?$/.test(file))
        .map(([file, source]) => [`/${file.split('/').slice(1, -1).join('/')}`, readRouteAccess(source)]),
    );

    expect(compareRouteAccess(ROUTE_ACCESS, actual)).toEqual([]);
  });

  test('ロールの定数が，仕様の表の範囲と一致する', () => {
    expect([...WRITE_ROLES].sort()).toEqual(['admin', 'editor', 'master']);
    expect([...ORG_SETTINGS_ROLES].sort()).toEqual(['admin', 'master']);
    expect([...MANAGE_ROLES].sort()).toEqual(['admin', 'master']);
  });

  test('検査の対象にならない場所（Pages Router・src の外の app）にルートを置いていない', () => {
    const found = ['app', 'pages', 'src/pages'].filter((dir) => existsSync(path.join(ROOT_DIR, dir)));
    expect(found, 'API ルートは src/app に置く').toEqual([]);
  });
});

describe('RLS を通らない経路・ログインの確認方法', () => {
  test('service role のクライアントを使うのは，理由を書いたファイルだけ', () => {
    expectOnlyListed(
      filesWhere((source, file) => importsModule(source, file, 'lib/supabase/admin')),
      ADMIN_CLIENT_FILES,
      '利用者のトークンのクライアントでは書けない理由を確かめ，ADMIN_CLIENT_FILES に足す',
    );
  });

  test('service role キーを参照するのは admin.ts だけ', () => {
    expectOnlyListed(
      filesWhere((source) => mentions(source, 'SERVICE_ROLE')),
      SERVICE_ROLE_KEY_FILES,
      'キーを直接読まず createAdminClient を使う',
    );
  });

  test('Supabase Auth のログインの確認を直接使うのは login-user.ts だけ', () => {
    expectOnlyListed(
      filesWhere((source) => usesAuthLookup(source)),
      AUTH_LOOKUP_FILES,
      'authenticate() か getLoginUser() を使う（直接では AI クライアントのトークンを見分けられない）',
    );
  });

  test('サーバーアクションは一覧にあるものだけ', () => {
    expectOnlyListed(
      filesWhere((source) => hasServerAction(source)),
      SERVER_ACTION_FILES,
      'サーバーアクションの中でロールを確かめ，SERVER_ACTION_FILES に足す',
    );
  });

  test('ブラウザに配られる NEXT_PUBLIC_ の環境変数に，秘密の値の名前が無い', () => {
    const configFiles = [
      'next.config.ts',
      ...readdirSync(ROOT_DIR).filter((file) => /^\.env.*\.example$/.test(file)),
      ...readdirSync(path.join(ROOT_DIR, '.github/workflows'))
        .filter((file) => /\.ya?ml$/.test(file))
        .map((file) => `.github/workflows/${file}`),
    ];
    const texts = [...SOURCES.values(), ...configFiles.map((file) => readFileSync(path.join(ROOT_DIR, file), 'utf8'))];

    expect(texts.flatMap(findPublicSecrets)).toEqual([]);
  });
});

// 検査が何も見つけられなくなっても上のテストは通りうるため，違反のあるソースで検査そのものを確かめる
describe('検査の自己テスト', () => {
  const IMPORTS = `
    import { authenticate } from '@/lib/auth/authenticate';
    import { getLoginUser } from '@/lib/auth/login-user';
    import { WRITE_ROLES } from '@/lib/auth/session';
  `;
  const RETURN_ERROR = 'if (auth instanceof NextResponse) return auth;';
  const readGet = (body: string, imports = IMPORTS) =>
    readRouteAccess(`${imports} export async function GET(request, { params }) { ${body} }`).GET;

  describe('readRouteAccess', () => {
    test.each([
      ['ロールなし', `const auth = await authenticate(); ${RETURN_ERROR}`, 'ALL_MEMBERS'],
      ['ロールあり', `const auth = await authenticate(WRITE_ROLES); ${RETURN_ERROR}`, 'WRITE_ROLES'],
      ['params が先', `const { id } = await params; const auth = await authenticate(); ${RETURN_ERROR}`, 'ALL_MEMBERS'],
      ['params が後', `const auth = await authenticate(); ${RETURN_ERROR} const { id } = await params;`, 'ALL_MEMBERS'],
      ['波括弧つき', 'const auth = await authenticate(); if (auth instanceof NextResponse) { return auth; }', 'ALL_MEMBERS'],
      ['ログインだけ', 'const user = await getLoginUser(supabase); if (!user) { return unauthorized(); }', 'LOGIN'],
      ['認証なし', 'return NextResponse.json({});', 'NONE'],
      ['コメントの中だけ', '/* await authenticate(WRITE_ROLES) */ return NextResponse.json({});', 'NONE'],
    ])('%s を読み取る', (_label, body, expected) => {
      expect(readGet(body)).toBe(expected);
    });

    test.each([
      ['認証より先に処理する', `const body = await request.json(); const auth = await authenticate(); ${RETURN_ERROR}`],
      ['条件つきで認証する', `if (request.ok) { const auth = await authenticate(); ${RETURN_ERROR} }`],
      ['await しない', `const auth = authenticate(); ${RETURN_ERROR}`],
      ['結果を捨てる', 'await authenticate(WRITE_ROLES); return NextResponse.json({});'],
      ['エラーを返さない', 'const auth = await authenticate(); return NextResponse.json({});'],
      ['別の変数を返す', 'const auth = await authenticate(); if (auth instanceof NextResponse) return other;'],
      ['判定が逆', 'const auth = await authenticate(); if (!(auth instanceof NextResponse)) return auth;'],
      ['ロールを直に書く', `const auth = await authenticate(['viewer']); ${RETURN_ERROR}`],
      ['共通でない定数を渡す', `const auth = await authenticate(MY_ROLES); ${RETURN_ERROR}`],
      ['未ログインでも続ける', 'const user = await getLoginUser(supabase); return NextResponse.json({});'],
    ])('%s のは違反', (_label, body) => {
      expect(readGet(body)).toMatch(/^違反: /);
    });

    test('同じ名前の別の関数・定数を使うのは違反', () => {
      const withAuth = `const auth = await authenticate(WRITE_ROLES); ${RETURN_ERROR}`;
      const authImport = `import { authenticate } from '@/lib/auth/authenticate';`;

      expect(readGet(withAuth, 'const authenticate = async () => ({});')).toMatch(/^違反: /);
      expect(readGet(withAuth, `${authImport} const WRITE_ROLES = ['viewer'];`)).toMatch(/^違反: /);
      expect(readGet(withAuth, `${authImport} import { MANAGE_ROLES as WRITE_ROLES } from '@/lib/auth/roles';`)).toMatch(
        /^違反: /,
      );
    });

    test('どの書き方の export でもメソッドを見落とさない', () => {
      const access = readRouteAccess(`
        ${IMPORTS}
        export const dynamic = 'force-dynamic';
        export const GET = async () => { const auth = await authenticate(); ${RETURN_ERROR} };
        async function handle() { return new Response(); }
        export { handle as POST };
        export const { PUT, DELETE } = handlers;
        export const PATCH = withAuth(handle);
        export { HEAD } from './other';
        export * from './more';
      `);

      expect(access).toEqual({
        GET: 'ALL_MEMBERS',
        POST: 'NONE',
        PUT: expect.stringMatching(/^違反: /),
        DELETE: expect.stringMatching(/^違反: /),
        PATCH: expect.stringMatching(/^違反: /),
        HEAD: expect.stringMatching(/^違反: /),
        '*': expect.stringMatching(/^違反: /),
      });
    });
  });

  describe('compareRouteAccess', () => {
    test('一致すれば空', () => {
      expect(
        compareRouteAccess(
          { '/api/a': { GET: 'ALL_MEMBERS', POST: isPublic('理由') } },
          { '/api/a': { GET: 'ALL_MEMBERS', POST: 'NONE' } },
        ),
      ).toEqual([]);
    });

    test('一覧に無いルート・メソッドは，ロールを決めて足すよう伝える', () => {
      const problems = compareRouteAccess(
        { '/api/a': { GET: 'ALL_MEMBERS' } },
        { '/api/a': { GET: 'ALL_MEMBERS', POST: 'NONE' }, '/api/b': { GET: 'ALL_MEMBERS' } },
      );

      expect(problems).toEqual([
        expect.stringMatching(/^POST \/api\/a: 一覧に無い.*ロールを決めて ROUTE_ACCESS に足す/),
        expect.stringMatching(/^GET \/api\/b: 一覧に無い.*ロールを決めて ROUTE_ACCESS に足す/),
      ]);
    });

    test('ロールの違い・消えたメソッドを見つける', () => {
      const problems = compareRouteAccess(
        { '/api/a': { GET: 'MANAGE_ROLES', POST: 'WRITE_ROLES' } },
        { '/api/a': { GET: 'ALL_MEMBERS' } },
      );

      expect(problems).toEqual([
        expect.stringContaining('GET /api/a: 仕様は MANAGE_ROLES，実装は ALL_MEMBERS'),
        expect.stringContaining('POST /api/a: 一覧にあるが実装に無い'),
      ]);
    });
  });

  test.each([
    [`import { createAdminClient } from '@/lib/supabase/admin';`, true],
    [`import { createAdminClient as c } from '../supabase/admin';`, true],
    [`import * as admin from '../supabase/admin.ts';`, true],
    [`export { createAdminClient } from '../supabase/admin';`, true],
    [`const admin = await import('@/lib/supabase/admin');`, true],
    [`const admin = require('@/lib/supabase/admin');`, true],
    [`import type { AuditContext } from '@/lib/supabase/admin';`, false],
    [`import { type AuditContext } from '@/lib/supabase/admin';`, false],
    [`import { createClient } from '@/lib/supabase/server';`, false],
  ])('importsModule: %s -> %s', (source, expected) => {
    expect(importsModule(source, 'lib/auth/example.ts', 'lib/supabase/admin')).toBe(expected);
  });

  test.each([
    ['process.env.SUPABASE_SERVICE_ROLE_KEY', true],
    [`process.env['SUPABASE_SERVICE_ROLE_KEY']`, true],
    ['const { SUPABASE_SERVICE_ROLE_KEY: key } = process.env', true],
    ['process.env[`SUPABASE_SERVICE_ROLE_${suffix}`]', true],
    ['// SUPABASE_SERVICE_ROLE_KEY は使わない', false],
  ])('mentions: %s -> %s', (source, expected) => {
    expect(mentions(source, 'SERVICE_ROLE')).toBe(expected);
  });

  test.each([
    ['await supabase.auth.getUser()', true],
    ['await supabase?.auth?.getUser(token)', true],
    [`await supabase.auth['getUser']()`, true],
    ['const { getUser } = supabase.auth', true],
    ['const { getUser: find } = supabase.auth', true],
    ['await supabase.auth.getClaims()', true],
    ['await supabase.auth.getSession()', true],
    ['await admin.auth.admin.getUserById(id)', false],
    ['await getSession(supabase)', false],
    ['// supabase.auth.getUser() は使わない', false],
  ])('usesAuthLookup: %s -> %s', (source, expected) => {
    expect(usesAuthLookup(source)).toBe(expected);
  });

  test.each([
    [`'use server'; export async function save() {}`, true],
    [`async function save() { 'use server'; }`, true],
    [`<form action={async () => { "use server"; }} />`, true],
    [`'use client'; const text = 'use server';`, false],
  ])('hasServerAction: %s -> %s', (source, expected) => {
    expect(hasServerAction(source)).toBe(expected);
  });

  test('findPublicSecrets: 秘密の値の名前だけを見つける', () => {
    const names = 'NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_MY_SECRET STAGING_BYPASS_SECRET';
    expect(findPublicSecrets(names)).toEqual(['NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_MY_SECRET']);
  });
});

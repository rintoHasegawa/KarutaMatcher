// かるた会を作り，指定した人をマスターにする（運営用）．
// 生徒・子供が誤ってたくさん作るのを防ぐため，アプリからはかるた会を作れない（POST /api/organizations は常に 403）．
// アプリには会をまたぐ「運営」のロールが無いので，運営が service role のキーを持つ手元からこのスクリプトで作る．
//
// 使い方: npm run org:create -- --env <local|staging|production> --name <かるた会の名前> --master <メールアドレス> [--apply]
//   --env     対象の環境（必須．既定値は無い）
//   --name    かるた会の名前（ORG_NAME_MAX_LENGTH 文字以内．同名の会が既にあれば止める）
//   --master  マスターになる人のメールアドレス．その環境のアプリに一度 Google ログイン済みであること
//   --apply   実際に作る．付けなければ，確認（読み取りだけ）をして内容を表示し，何も書き込まない
// 終了コード: 0 = 成功（内容の表示だけの場合を含む）/ 1 = 失敗 / 2 = 前提不備（引数・環境変数ファイル・接続先）
//
// 接続先は，指定した環境の環境変数ファイル（TARGETS の envFile）の NEXT_PUBLIC_SUPABASE_URL・SUPABASE_SERVICE_ROLE_KEY
// だけから読む．シェルの環境変数は見ない（別の環境の値が残っていても取り違えないため）．
// URL のホストが指定した環境のものでなければ，接続せずに止める．
//
// 変更履歴には，マスターの登録が操作者なし（「システム」）として残る．操作したのは運営で，
// アプリの利用者ではないため（マスター本人を操作者にすると，本人が作ったように見える）．
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';

import {
  EXIT_FAILED,
  EXIT_OK,
  EXIT_PRECONDITION,
  STAGING_SUPABASE_HOST,
  findAuthUser,
  unwrap,
} from './staging-seed.mjs';

/** かるた会名の最大文字数 */
export const ORG_NAME_MAX_LENGTH = 50;

/** 作った会でのロール */
export const MASTER_ROLE = 'master';

/** ブラウザ検証のデータの接頭辞（残りの掃除 scripts/browser-verify/cleanup.mjs で会ごと消す対象になる） */
const VERIFY_PREFIX = 'verify-';

/**
 * 環境ごとの環境変数ファイル（リポジトリ直下）・許可する Supabase のオリジン・アプリの URL．
 * 本番のファイル名を .env.production.local にしないのは，Next.js が next build / next start で自動で読み込み，
 * 手元のアプリが本番の DB につながってしまうため．
 */
export const TARGETS = {
  local: {
    envFile: '.env.local',
    origins: ['http://127.0.0.1:54321', 'http://localhost:54321'],
    appUrl: 'http://localhost:3000',
  },
  staging: {
    envFile: '.env.verify.staging',
    origins: [`https://${STAGING_SUPABASE_HOST}`],
    appUrl: 'https://staging--karuta-matcher.netlify.app',
  },
  production: {
    envFile: '.env.ops.production.local',
    origins: ['https://fbgoamakfiijmcjhozzu.supabase.co'],
    appUrl: 'https://karuta-matcher.netlify.app',
  },
};

const REPO_ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const LOG = '[create-org]';
const USAGE =
  '使い方: npm run org:create -- --env <local|staging|production> --name <かるた会の名前> --master <メールアドレス> [--apply]';

/**
 * コマンドライン引数を読む．
 * @returns { env, name, email, apply } または { error }
 */
export function parseCliArgs(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        env: { type: 'string', multiple: true },
        name: { type: 'string', multiple: true },
        master: { type: 'string', multiple: true },
        apply: { type: 'boolean' },
      },
    }));
  } catch (err) {
    return { error: `引数が不正です: ${err.message}` };
  }

  for (const option of ['env', 'name', 'master']) {
    if (!values[option]) return { error: `--${option} を指定してください` };
    if (values[option].length > 1) return { error: `--${option} は 1 つだけ指定してください` };
  }

  const [env] = values.env;
  if (!Object.hasOwn(TARGETS, env)) {
    return { error: `--env は ${Object.keys(TARGETS).join(' / ')} のいずれかです: ${env}` };
  }

  const name = values.name[0].trim();
  if (!name) return { error: 'かるた会の名前が空です' };
  if (name.length > ORG_NAME_MAX_LENGTH) {
    return {
      error: `かるた会の名前は${ORG_NAME_MAX_LENGTH}文字以内で指定してください（${name.length}文字）`,
    };
  }
  if (name.startsWith(VERIFY_PREFIX)) {
    return {
      error: `${VERIFY_PREFIX} で始まる名前は，ブラウザ検証の後始末で会ごと消されるため使えません: ${name}`,
    };
  }

  const email = values.master[0].trim();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return { error: `メールアドレスではありません: ${email}` };

  return { env, name, email, apply: values.apply ?? false };
}

/**
 * 環境変数ファイルの本文から接続情報を取り出し，接続先が指定した環境であることを確かめる（違えば例外）．
 * URL は秘密ではないので表示してよい．
 */
export function readTargetConfig(env, envText) {
  const { envFile, origins } = TARGETS[env];
  const vars = parseEnv(envText);
  const url = vars.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) {
    throw new Error(`NEXT_PUBLIC_SUPABASE_URL が設定されていません（${envFile} を確認してください）`);
  }
  if (!URL.canParse(url)) throw new Error(`NEXT_PUBLIC_SUPABASE_URL が不正です: ${url}`);
  const { origin } = new URL(url);
  if (!origins.includes(origin)) {
    throw new Error(
      `接続先が ${env} の Supabase ではないため止めます: ${origin}（許可: ${origins.join(' / ')}）`,
    );
  }
  if (!vars.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(`SUPABASE_SERVICE_ROLE_KEY が設定されていません（${envFile} を確認してください）`);
  }
  return { url: origin, serviceRoleKey: vars.SUPABASE_SERVICE_ROLE_KEY };
}

/** Google で一度でもログインしたことがあるか（招待されただけの人は false） */
export function hasGoogleLogin(user) {
  return user.app_metadata?.providers?.includes('google') ?? false;
}

/** 同じ名前のかるた会を探す */
export async function findOrgsByName(admin, name) {
  return unwrap(admin.from('organizations').select('id, name').eq('name', name), '同名の会の確認');
}

/**
 * かるた会を作り，ユーザーを master として所属させる．途中で失敗したら，作った会を消して例外を投げる．
 * ID を先に決めるのは，作成の応答だけが届かなかった場合にも，作られた会を消せるようにするため．
 * @returns 作ったかるた会の ID
 */
export async function createOrganization(admin, { name, userId }) {
  const orgId = randomUUID();
  try {
    await unwrap(admin.from('organizations').insert({ id: orgId, name }), 'かるた会の作成');
    // auth ユーザーとの橋渡しの users 行（既にあればそのまま）
    await unwrap(
      admin.from('users').upsert({ id: userId }, { onConflict: 'id' }),
      'users 行の作成',
    );
    await unwrap(
      admin.from('memberships').insert({ user_id: userId, org_id: orgId, role: MASTER_ROLE }),
      'マスターの登録',
    );
  } catch (err) {
    // 所属の行は会の削除で連鎖して消える
    try {
      await unwrap(admin.from('organizations').delete().eq('id', orgId), '作った会の削除');
    } catch (cleanupErr) {
      throw new Error(
        `${err.message}\n${cleanupErr.message}．かるた会 ${orgId} が残っている可能性があります．Supabase のダッシュボードで確認して消してください`,
      );
    }
    throw new Error(`${err.message}（作りかけの会は残していません）`);
  }
  return orgId;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.error) {
    console.error(`${LOG} ${args.error}`);
    console.error(USAGE);
    return EXIT_PRECONDITION;
  }
  const { envFile, appUrl } = TARGETS[args.env];

  let config;
  try {
    const envPath = path.join(REPO_ROOT, envFile);
    if (!fs.existsSync(envPath)) {
      throw new Error(
        `${envPath} がありません（作り方は docs/02_ENV/ENV_02_環境構築手順.md「環境変数の設定」）`,
      );
    }
    config = readTargetConfig(args.env, fs.readFileSync(envPath, 'utf8'));
  } catch (err) {
    console.error(`${LOG} ${err.message}`);
    return EXIT_PRECONDITION;
  }

  console.log(`${LOG} 環境: ${args.env}（${config.url}）`);
  console.log(`${LOG} かるた会の名前: ${args.name}`);
  console.log(`${LOG} マスター: ${args.email}`);

  const { createClient } = await import('@supabase/supabase-js');
  const admin = createClient(config.url, config.serviceRoleKey, {
    auth: { persistSession: false },
  });

  const user = await findAuthUser(admin, args.email);
  if (!user || !hasGoogleLogin(user)) {
    console.error(
      `${LOG} ${args.email} は ${args.env} にまだ Google でログインしていません．何も書き込んでいません`,
    );
    console.error(
      `先に ${appUrl} にそのアカウントで Google ログインしてもらってから，もう一度実行してください`,
    );
    return EXIT_FAILED;
  }

  const sameName = await findOrgsByName(admin, args.name);
  if (sameName.length) {
    console.error(
      `${LOG} 同じ名前のかるた会が既にあります（${sameName.map((o) => o.id).join(', ')}）．何も書き込んでいません`,
    );
    console.error('既に作っていないか確かめ，別の会なら区別できる名前にしてください');
    return EXIT_FAILED;
  }

  if (!args.apply) {
    console.log(`${LOG} 確認だけで，何も書き込んでいません．作るには --apply を付けて実行してください`);
    return EXIT_OK;
  }

  const orgId = await createOrganization(admin, { name: args.name, userId: user.id });
  console.log(`${LOG} かるた会「${args.name}」を作り，${args.email} をマスターにしました`);
  console.log(`${LOG} ${appUrl}/o/${orgId}/matches`);
  return EXIT_OK;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(`${LOG} 失敗しました: ${err.message}`);
      process.exitCode = EXIT_FAILED;
    },
  );
}

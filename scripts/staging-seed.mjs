// staging にデモデータ（supabase/seed.sql の「テストかるた会」）を投入し，指定したユーザーを master として所属させる．
// staging の DB には seed も dev_autojoin トリガーも無く，Google ログインしてもどのかるた会にも所属しないため，
// 手作業でデータを作らずに staging の画面を確かめられるようにする．
//
// 使い方: npm run staging:seed -- <メールアドレス> [--reset] [--dry-run]
//   <メールアドレス>  staging に Google ログイン済みのユーザー（auth.users）．見つからなければ何も書き込まずに止める
//   --reset          テストかるた会のデータ（区分・選手・対戦・休み・団体戦・操作履歴）を消してから入れ直す
//   --dry-run        seed.sql から取り出す件数を表示するだけ（staging に接続しない）
// 終了コード: 0 = 成功 / 1 = 失敗 / 2 = 前提不備（引数・環境変数ファイル・接続先）
//
// 接続先はリポジトリ直下の .env.verify.staging（NEXT_PUBLIC_SUPABASE_URL・SUPABASE_SERVICE_ROLE_KEY）だけから読み，
// URL のホストが staging（STAGING_SUPABASE_HOST）でなければ書き込まずに止める（本番・ローカルは対象外）．
// シェルの環境変数は見ない（ローカルや本番の値が残っていても staging 以外に書き込まないため）．
//
// データは実行時に seed.sql をパースして取り出す（pre-push フックで seed.sql が自動更新されても追従する）．
// seed.sql は scripts/dump-seed.sh が書く「INSERT INTO public.<表> VALUES (...);」の 1 行 1 レコードで，
// 列名を持たないため，列の並びを TABLE_COLUMNS に持つ（マイグレーションで列を足したらここも足す．
// 列の数が合わない行があれば書き込む前に止める）．
//
// 何度実行しても重複しない: 行は seed.sql の id で「無ければ入れる」（既にある行は書き換えない）．
// staging で触って変わった行を seed の状態に戻すときは --reset を付ける．
// かるた会の名前は verify- で始まらない（ブラウザ検証のデータと区別するため）．
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_PRECONDITION = 2;

/** 書き込みを許す唯一の Supabase ホスト（staging．scripts/browser-verify/guard.mjs の許可リストと同じ） */
export const STAGING_SUPABASE_HOST = 'iyqxjjopmjjnbgpsuiby.supabase.co';

/** seed.sql の「テストかるた会」 */
export const DEMO_ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/** 所属させるときのロール */
export const DEMO_ROLE = 'master';

const REPO_ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const SEED_FILE = path.join(REPO_ROOT, 'supabase/seed.sql');
const ENV_FILE = path.join(REPO_ROOT, '.env.verify.staging');

/**
 * seed.sql の INSERT の値の並び（pg_dump の列順 = 列の attnum 順．supabase/migrations の追加順）．
 * jsonb の列は seed.sql では文字列で書かれるため JSON_COLUMNS で JSON に戻す．
 */
export const TABLE_COLUMNS = {
  grade_templates: ['id', 'name', 'org_id'],
  grade_options: ['id', 'template_id', 'label', 'sort_order', 'org_id'],
  organizations: ['id', 'name', 'grade_template_id', 'sort_order'],
  players: [
    'id',
    'org_id',
    'name',
    'grade_option_id',
    'rank',
    'is_guest',
    'guest_org_name',
    'deleted_at',
    'name_kana',
    'is_active',
    'updated_by',
  ],
  matches: [
    'id',
    'org_id',
    'date',
    'match_no',
    'player1_id',
    'player2_id',
    'winner_id',
    'card_diff',
    'note',
    'is_locked',
    'player1_rank',
    'player2_rank',
    'updated_by',
    'team_match_id',
  ],
};

const JSON_COLUMNS = { organizations: ['sort_order'] };

/**
 * 書き込まない列．grade_options.org_id は DB のトリガーが親のテンプレートから設定する（指定は無視される）．
 * updated_by は seed.sql では常に NULL（auth.users を持たないため）で，既定値と同じ．
 */
const SKIP_COLUMNS = { grade_options: ['org_id'] };

/** 1 行に収まる INSERT 文（dump-seed.sh の出力形式） */
const INSERT_LINE = /^INSERT INTO public\.(\w+) VALUES \((.*)\);$/;

/** 表への INSERT で始まる行（INSERT_LINE の形に合わないものを読み飛ばさないために使う） */
const INSERT_START = /^INSERT INTO (?:public\.)?(\w+)/;

/**
 * VALUES (...) の中身を値の配列にする．
 * 文字列は '...'（中の '' は ' 1 文字），NULL は null，true / false は真偽値，それ以外は数値として読む．
 * @param body - 括弧の内側（例: "'a', NULL, 3"）
 */
export function parseValues(body) {
  const values = [];
  let i = 0;
  const skipSpaces = () => {
    while (body[i] === ' ') i++;
  };

  while (i <= body.length) {
    skipSpaces();
    if (body[i] === "'") {
      let s = '';
      i++;
      for (;;) {
        if (i >= body.length) throw new Error(`引用符が閉じていません: ${body}`);
        if (body[i] === "'") {
          if (body[i + 1] === "'") {
            s += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        s += body[i++];
      }
      values.push(s);
    } else {
      const end = body.indexOf(',', i);
      const token = body.slice(i, end === -1 ? body.length : end).trim();
      i = end === -1 ? body.length : end;
      values.push(parseBareToken(token, body));
    }
    skipSpaces();
    if (i >= body.length) break;
    if (body[i] !== ',') throw new Error(`値の区切りが不正です: ${body}`);
    i++;
  }
  return values;
}

function parseBareToken(token, body) {
  if (token === 'NULL') return null;
  if (token === 'true') return true;
  if (token === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(token)) return Number(token);
  // E'...' 等の想定外の書き方は，取り違えて書き込まないよう止める
  throw new Error(`読めない値です（${token}）: ${body}`);
}

/**
 * seed.sql の本文から，TABLE_COLUMNS にある表の行を { 表名: [行オブジェクト] } で返す．
 * 列の数が TABLE_COLUMNS と合わない行（マイグレーションで列が増えた等）・1 行 1 レコードの形でない
 * INSERT（値に改行を含む等）があれば例外．
 */
export function parseSeed(sql) {
  const rows = Object.fromEntries(Object.keys(TABLE_COLUMNS).map((t) => [t, []]));
  for (const line of sql.split('\n')) {
    const m = INSERT_LINE.exec(line.trimEnd());
    if (!m) {
      const table = INSERT_START.exec(line)?.[1];
      if (table && Object.hasOwn(TABLE_COLUMNS, table)) {
        throw new Error(
          `${table} の INSERT が 1 行 1 レコードの形ではなく読めません（値に改行を含む行は未対応）: ${line.slice(0, 80)}`,
        );
      }
      continue;
    }
    const [, table, body] = m;
    const columns = TABLE_COLUMNS[table];
    if (!columns) continue;
    const values = parseValues(body);
    if (values.length !== columns.length) {
      throw new Error(
        `${table} の列の数が ${values.length} で，TABLE_COLUMNS の ${columns.length} と合いません` +
          `（マイグレーションで列が変わったら scripts/staging-seed.mjs の TABLE_COLUMNS を直す）`,
      );
    }
    const jsonColumns = JSON_COLUMNS[table] ?? [];
    rows[table].push(
      Object.fromEntries(
        columns.map((c, k) => [
          c,
          jsonColumns.includes(c) && typeof values[k] === 'string'
            ? JSON.parse(values[k])
            : values[k],
        ]),
      ),
    );
  }
  return rows;
}

/**
 * parseSeed の結果から，指定したかるた会に属する行だけを取り出す．
 * 区分の選択肢は「そのかるた会の区分テンプレートの選択肢」，対戦は選手もそのかるた会の行であることを確かめる．
 */
export function pickOrgRows(rows, orgId) {
  const organizations = rows.organizations.filter((o) => o.id === orgId);
  if (organizations.length !== 1) {
    throw new Error(`seed.sql にかるた会 ${orgId} がありません`);
  }
  if (organizations[0].name.startsWith('verify-')) {
    // verify- はブラウザ検証のデータの接頭辞で，残りの掃除（scripts/browser-verify/cleanup.mjs）の対象になる
    throw new Error(`かるた会の名前が verify- で始まっています: ${organizations[0].name}`);
  }

  const gradeTemplates = rows.grade_templates.filter((t) => t.org_id === orgId);
  const templateIds = new Set(gradeTemplates.map((t) => t.id));
  const gradeOptions = rows.grade_options.filter((o) => templateIds.has(o.template_id));
  const players = rows.players.filter((p) => p.org_id === orgId);
  const playerIds = new Set(players.map((p) => p.id));
  const matches = rows.matches.filter((m) => m.org_id === orgId);

  const optionIds = new Set(gradeOptions.map((o) => o.id));
  for (const p of players) {
    if (p.grade_option_id && !optionIds.has(p.grade_option_id)) {
      throw new Error(`選手 ${p.id} の区分 ${p.grade_option_id} がかるた会の区分にありません`);
    }
  }
  for (const m of matches) {
    for (const id of [m.player1_id, m.player2_id, m.winner_id]) {
      if (id && !playerIds.has(id)) {
        throw new Error(`対戦 ${m.id} の選手 ${id} がかるた会の選手にありません`);
      }
    }
    if (m.team_match_id) {
      // 団体戦（team_matches）は seed.sql に無いため，参照していると入れられない
      throw new Error(`対戦 ${m.id} が団体戦 ${m.team_match_id} を参照しています（未対応）`);
    }
  }
  const templateId = organizations[0].grade_template_id;
  if (templateId && !templateIds.has(templateId)) {
    throw new Error(`かるた会の区分テンプレート ${templateId} が seed.sql にありません`);
  }

  return {
    organization: organizations[0],
    gradeTemplates,
    gradeOptions,
    players,
    matches,
  };
}

/** 行から書き込まない列を除く */
export function writableRow(table, row) {
  const skip = SKIP_COLUMNS[table] ?? [];
  return Object.fromEntries(Object.entries(row).filter(([c]) => !skip.includes(c)));
}

/**
 * コマンドライン引数を読む．
 * @returns { email, reset, dryRun } または { error }
 */
export function parseArgs(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const positional = argv.filter((a) => !a.startsWith('--'));
  const unknown = [...flags].filter((f) => !['--reset', '--dry-run'].includes(f));
  if (unknown.length) return { error: `知らないオプションです: ${unknown.join(' ')}` };
  if (positional.length > 1)
    return { error: `メールアドレスは 1 つだけ指定してください: ${positional.join(' ')}` };
  const dryRun = flags.has('--dry-run');
  const email = positional[0];
  if (!email && !dryRun) return { error: 'メールアドレスを指定してください' };
  if (email && !email.includes('@')) return { error: `メールアドレスではありません: ${email}` };
  return { email, reset: flags.has('--reset'), dryRun };
}

/**
 * 接続先が staging の Supabase かを確かめ，違えば例外を投げる（URL は秘密ではないので表示してよい）
 */
export function assertStagingUrl(url) {
  if (!url)
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_URL が設定されていません（.env.verify.staging を確認してください）',
    );
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`NEXT_PUBLIC_SUPABASE_URL が不正です: ${url}`);
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== STAGING_SUPABASE_HOST) {
    throw new Error(
      `接続先が staging の Supabase ではないため書き込みません: ${url}（許可: https://${STAGING_SUPABASE_HOST}）`,
    );
  }
}

/** 環境変数ファイルの本文から接続情報を取り出し，staging であることを確かめる */
export function readStagingConfig(envText) {
  const env = parseEnv(envText);
  assertStagingUrl(env.NEXT_PUBLIC_SUPABASE_URL);
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY が設定されていません（.env.verify.staging を確認してください）',
    );
  }
  return { url: env.NEXT_PUBLIC_SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY };
}

/** Supabase の結果から data を取り出す．エラーなら label を付けて例外にする */
export async function unwrap(query, label) {
  const { data, error } = await query;
  if (error) throw new Error(`${label}に失敗: ${error.message}`);
  return data;
}

/** staging のテーブルに TABLE_COLUMNS の列がすべてあるかを，0 行の select で確かめる（無い列はエラーになる） */
async function assertColumnsExist(admin) {
  for (const [table, columns] of Object.entries(TABLE_COLUMNS)) {
    await unwrap(admin.from(table).select(columns.join(',')).limit(0), `${table} の列の確認`);
  }
}

/** メールアドレス（大文字小文字は区別しない）で auth.users を探す．見つからなければ null */
export async function findAuthUser(admin, email) {
  const target = email.toLowerCase();
  const perPage = 1000;
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error(`ユーザーの検索に失敗: ${error.message}`);
    const found = data.users.find((u) => u.email?.toLowerCase() === target);
    if (found) return found;
    if (data.users.length < perPage) return null;
  }
}

/**
 * かるた会のデータを消す（かるた会の行・メンバーの所属・招待は残す）．
 * 外部キーの向きに沿って，休み → 対戦 → 団体戦 → 選手 → 区分 の順に消し，
 * 最後に削除で書かれた分も含めて操作履歴（audit_logs）を消す．
 */
async function resetOrgData(admin, orgId) {
  const run = async (query, label) => (await unwrap(query, label)) ?? [];
  await run(admin.from('match_rests').delete().eq('org_id', orgId), '休みの削除');
  await run(admin.from('matches').delete().eq('org_id', orgId), '対戦の削除');
  await run(admin.from('team_matches').delete().eq('org_id', orgId), '団体戦の削除');
  await run(admin.from('players').delete().eq('org_id', orgId), '選手の削除');
  // organizations ↔ grade_templates は循環参照のため，参照を外してから消す
  await run(
    admin.from('organizations').update({ grade_template_id: null }).eq('id', orgId),
    '区分テンプレートの紐付けの解除',
  );
  const templateIds = (
    await run(
      admin.from('grade_templates').select('id').eq('org_id', orgId),
      '区分テンプレートの取得',
    )
  ).map((t) => t.id);
  if (templateIds.length) {
    await run(
      admin.from('grade_options').delete().in('template_id', templateIds),
      '区分の選択肢の削除',
    );
    await run(
      admin.from('grade_templates').delete().in('id', templateIds),
      '区分テンプレートの削除',
    );
  }
  await run(admin.from('audit_logs').delete().eq('org_id', orgId), '操作履歴の削除');
}

/** 無い行だけを入れる（id が既にある行は書き換えない） */
async function insertMissing(admin, table, rows, label) {
  if (!rows.length) return;
  await unwrap(
    admin.from(table).upsert(
      rows.map((r) => writableRow(table, r)),
      { onConflict: 'id', ignoreDuplicates: true },
    ),
    label,
  );
}

/**
 * かるた会のデータを入れる．循環参照（organizations ↔ grade_templates）のため，
 * かるた会を区分テンプレート無しで入れ → 区分テンプレート・選択肢を入れ → 紐付けが空なら紐付ける．
 */
async function seedOrg(admin, data) {
  const { grade_template_id: templateId, ...org } = data.organization;
  await insertMissing(admin, 'organizations', [org], 'かるた会の作成');
  await insertMissing(admin, 'grade_templates', data.gradeTemplates, '区分テンプレートの作成');
  await insertMissing(admin, 'grade_options', data.gradeOptions, '区分の選択肢の作成');
  if (templateId) {
    await unwrap(
      admin
        .from('organizations')
        .update({ grade_template_id: templateId })
        .eq('id', org.id)
        .is('grade_template_id', null),
      '区分テンプレートの紐付け',
    );
  }
  await insertMissing(admin, 'players', data.players, '選手の作成');
  await insertMissing(admin, 'matches', data.matches, '対戦の作成');
}

/** ユーザーをかるた会に master として所属させる（既に所属していればロールを master にする） */
async function ensureMembership(admin, userId, orgId) {
  // auth ユーザーとの橋渡しの users 行（scripts/create-org.mjs と同じく冪等に確保）
  await unwrap(admin.from('users').upsert({ id: userId }, { onConflict: 'id' }), 'users 行の作成');
  await unwrap(
    admin
      .from('memberships')
      .upsert(
        { user_id: userId, org_id: orgId, role: DEMO_ROLE },
        { onConflict: 'user_id,org_id' },
      ),
    '所属の設定',
  );
}

function summary(data) {
  return (
    `区分テンプレート ${data.gradeTemplates.length}・区分の選択肢 ${data.gradeOptions.length}・` +
    `選手 ${data.players.length}・対戦 ${data.matches.length}`
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(`[staging-seed] ${args.error}`);
    console.error('使い方: npm run staging:seed -- <メールアドレス> [--reset] [--dry-run]');
    return EXIT_PRECONDITION;
  }

  const data = pickOrgRows(parseSeed(fs.readFileSync(SEED_FILE, 'utf8')), DEMO_ORG_ID);
  console.log(`[staging-seed] seed.sql の「${data.organization.name}」: ${summary(data)}`);
  if (args.dryRun) return EXIT_OK;

  let config;
  try {
    if (!fs.existsSync(ENV_FILE)) {
      throw new Error(
        `${ENV_FILE} がありません（作り方は docs/02_ENV/ENV_02_環境構築手順.md「staging 検証用の環境変数」）`,
      );
    }
    config = readStagingConfig(fs.readFileSync(ENV_FILE, 'utf8'));
  } catch (err) {
    console.error(`[staging-seed] ${err.message}`);
    return EXIT_PRECONDITION;
  }

  const { createClient } = await import('@supabase/supabase-js');
  const admin = createClient(config.url, config.serviceRoleKey, {
    auth: { persistSession: false },
  });
  console.log(`[staging-seed] 接続先: ${config.url}`);

  await assertColumnsExist(admin);

  const user = await findAuthUser(admin, args.email);
  if (!user) {
    console.error(`[staging-seed] staging にユーザー ${args.email} がいません．`);
    console.error(
      '先に staging（https://staging--karuta-matcher.netlify.app）にそのアカウントで Google ログインしてから再実行してください（何も書き込んでいません）',
    );
    return EXIT_FAILED;
  }

  if (args.reset) {
    console.log('[staging-seed] --reset: かるた会のデータを消します');
    await resetOrgData(admin, DEMO_ORG_ID);
  }
  await seedOrg(admin, data);
  await ensureMembership(admin, user.id, DEMO_ORG_ID);

  console.log(`[staging-seed] 「${data.organization.name}」（${DEMO_ORG_ID}）を用意しました`);
  console.log(`[staging-seed] ${args.email} を ${DEMO_ROLE} として所属させました`);
  if (!args.reset) {
    console.log(
      '[staging-seed] 既にあった行は書き換えていません（seed の状態に戻すときは --reset）',
    );
  }
  return EXIT_OK;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(`[staging-seed] 失敗しました: ${err.message}`);
      process.exitCode = EXIT_FAILED;
    },
  );
}

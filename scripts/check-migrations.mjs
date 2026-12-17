// supabase/migrations/ のマイグレーションの版（ファイル名の先頭の数字）を確かめる（Issue #234）．
//   - 版の重なり: 同じ版のファイルが 2 つ以上ある（supabase start・db push が schema_migrations_pkey の重複で失敗する）
//   - 版の逆転: 比べる相手（マージ先のブランチ）に無いファイルの版が，相手の最新の版以前である
//     （staging・本番の supabase db push が失敗する・環境ごとに適用順が変わるおそれがある）
// 2026-12-17，手で切りのよい時刻を付けた 2 つのマイグレーションの版が重なり，CI の db-test の
// supabase start で初めて分かったことを受けて，CI と pre-push で早く見つける．
//
// 使い方:
//   node scripts/check-migrations.mjs                               作業ツリーの supabase/migrations/ の重なりだけを確かめる
//   node scripts/check-migrations.mjs --head <rev> --base <rev>     <rev> のコミットのファイル一覧どうしで，重なりと逆転を確かめる
//     --head: 確かめるコミット（省略時は作業ツリー）．--base: 比べる相手（省略時は逆転を確かめない）
//     --github: GitHub Actions の注釈（::error::・::warning::）も出す
// 終了コード: 0 = 問題なし，1 = 重なり・逆転がある，2 = 確かめられない（--head のファイル一覧が取れない・引数の誤り）
//   --base のファイル一覧が取れない（ref が無い等）ときは，警告を出して重なりだけを確かめる
// GitHub Actions のランナーに入っている node だけで動くよう，node: の組み込みモジュール以外に依存しない．
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_DIR = 'supabase/migrations';

// Supabase CLI がマイグレーションとして読むファイル名（<版>_<名前>.sql）
const MIGRATION_FILE_PATTERN = /^([0-9]+)_.*\.sql$/;

/** パスの最後の要素（ファイル名） */
function baseName(file) {
  return file.slice(file.lastIndexOf('/') + 1);
}

/**
 * マイグレーションのファイル名から版を取り出す（Supabase CLI と同じく最初の "_" より前の数字）
 * @param {string} file ファイル名またはパス
 * @returns {string | null} 版．マイグレーションのファイル名でなければ null
 */
export function parseMigrationVersion(file) {
  const match = baseName(file).match(MIGRATION_FILE_PATTERN);
  return match ? match[1] : null;
}

/** 版を数として比べる（桁数が違っても正しく比べるため BigInt を使う） */
export function compareVersions(a, b) {
  const x = BigInt(a);
  const y = BigInt(b);
  if (x < y) return -1;
  if (x > y) return 1;
  return 0;
}

/**
 * ファイル一覧からマイグレーションだけを取り出し，版の昇順（同じ版はファイル名順）に並べる
 * @param {string[]} files
 * @returns {{ file: string, version: string }[]}
 */
export function listMigrations(files) {
  const migrations = [];
  const seen = new Set();
  for (const file of files) {
    const version = parseMigrationVersion(file);
    if (version === null || seen.has(file)) continue;
    seen.add(file);
    migrations.push({ file, version });
  }
  return migrations.sort(
    (a, b) => compareVersions(a.version, b.version) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0),
  );
}

/**
 * 同じ版のマイグレーションを探す
 * @param {{ file: string, version: string }[]} migrations
 * @returns {{ version: string, files: string[] }[]} 版の昇順
 */
export function findDuplicateVersions(migrations) {
  const byVersion = new Map();
  for (const { file, version } of listMigrations(migrations.map((m) => m.file))) {
    // schema_migrations の主キーは版の文字列のため，文字列として同じものを重なりとみなす
    if (!byVersion.has(version)) byVersion.set(version, { version, files: [] });
    byVersion.get(version).files.push(file);
  }
  return [...byVersion.values()].filter((entry) => entry.files.length > 1);
}

/**
 * 比べる相手に無いマイグレーションのうち，相手の最新の版以前のものを探す
 * @param {string[]} headFiles 確かめるファイル一覧
 * @param {string[]} baseFiles 比べる相手のファイル一覧
 * @returns {{ latest: { file: string, version: string } | null, added: { file: string, version: string }[],
 *   outdated: { file: string, version: string }[] }}
 */
export function findOutdatedMigrations(headFiles, baseFiles) {
  const base = listMigrations(baseFiles);
  const latest = base.length > 0 ? base[base.length - 1] : null;
  const baseNames = new Set(base.map((m) => baseName(m.file)));
  const added = listMigrations(headFiles).filter((m) => !baseNames.has(baseName(m.file)));
  const outdated = latest ? added.filter((m) => compareVersions(m.version, latest.version) <= 0) : [];
  return { latest, added, outdated };
}

/**
 * 重なりと逆転を確かめる
 * @param {{ headFiles: string[], baseFiles?: string[] | null }} input
 *   baseFiles が null・省略のときは逆転を確かめず，重なりは headFiles だけで確かめる．
 *   与えたときは，マージした結果を想定して headFiles と baseFiles を合わせた一覧で重なりを確かめる
 */
export function checkMigrations({ headFiles, baseFiles = null }) {
  const hasBase = Array.isArray(baseFiles);
  const all = hasBase ? [...headFiles, ...baseFiles] : headFiles;
  // 同じファイル名は 1 つと数える（head と base の両方にあるファイル）
  const unique = listMigrations([...new Map(all.map((f) => [baseName(f), f])).values()]);
  const duplicates = findDuplicateVersions(unique);
  const { latest, added, outdated } = hasBase
    ? findOutdatedMigrations(headFiles, baseFiles)
    : { latest: null, added: [], outdated: [] };
  const baseNames = new Set(hasBase ? listMigrations(baseFiles).map((m) => baseName(m.file)) : []);
  return {
    ok: duplicates.length === 0 && outdated.length === 0,
    checkedBase: hasBase,
    // 改名先の提案の下限．head・base のどの版とも重ならないよう，全ファイルの最大の版を持つ
    maxVersion: unique.length > 0 ? unique.map((m) => m.version).sort(compareVersions).at(-1) : null,
    duplicates: duplicates.map((d) => ({
      version: d.version,
      files: d.files.map((file) => ({ file, inBase: baseNames.has(baseName(file)) })),
    })),
    latest,
    added,
    outdated,
  };
}

/** 日時を Supabase CLI（supabase migration new）と同じ形の版にする（UTC の YYYYMMDDHHMMSS） */
export function formatVersion(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    String(date.getUTCFullYear()) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds())
  );
}

/**
 * 改名先の版の候補を count 個作る．今の時刻の版を基本にし，after（既存の最新の版）以前なら after の次にする．
 * 候補どうしも重ならないよう 1 ずつ増やす
 */
export function suggestVersions(count, { after = null, now = new Date() } = {}) {
  let next = BigInt(formatVersion(now));
  if (after !== null && next <= BigInt(after)) next = BigInt(after) + 1n;
  const versions = [];
  for (let i = 0; i < count; i++) versions.push((next + BigInt(i)).toString());
  return versions;
}

/** 版を差し替えたファイル名（パス）にする */
function renameVersion(file, version) {
  const dir = file.slice(0, file.lastIndexOf('/') + 1);
  const name = baseName(file);
  return dir + version + name.slice(name.indexOf('_'));
}

/**
 * 結果を人が読む文章（行の配列）にする．問題が無ければ空の配列
 * @param {ReturnType<typeof checkMigrations>} result
 * @param {{ baseLabel?: string, now?: Date }} [options] baseLabel: 比べる相手の名前（例: origin/main）
 */
export function formatReport(result, { baseLabel = '比べる相手', now = new Date() } = {}) {
  if (result.ok) return [];
  const lines = ['マイグレーションの版（ファイル名の先頭の数字）に問題があります．'];

  // 改名するファイル: 重なりのうち比べる相手に無いもの（相手が無いときは 2 つ目以降）と，逆転しているもの
  const toRename = [];
  const addRename = (file) => {
    if (!toRename.includes(file)) toRename.push(file);
  };

  for (const dup of result.duplicates) {
    lines.push(`- 版 ${dup.version} が重なっています（Supabase の適用で schema_migrations_pkey の重複になります）:`);
    for (const { file, inBase } of dup.files) {
      lines.push(`    ${file}${inBase ? `（${baseLabel} にある）` : ''}`);
    }
    const notInBase = dup.files.filter((f) => !f.inBase).map((f) => f.file);
    const targets = result.checkedBase && notInBase.length < dup.files.length ? notInBase : notInBase.slice(1);
    targets.forEach(addRename);
  }

  if (result.outdated.length > 0 && result.latest) {
    lines.push(
      `- ${baseLabel} の最新の版 ${result.latest.version}（${baseName(result.latest.file)}）以前の版のマイグレーションを足しています` +
        '（staging・本番の supabase db push が失敗する・環境ごとに適用順が変わるおそれがあります）:',
    );
    for (const { file } of result.outdated) lines.push(`    ${file}`);
    result.outdated.forEach((m) => addRename(m.file));
  }

  lines.push('直し方:');
  lines.push(
    result.checkedBase
      ? `  ${baseLabel} に無い（このブランチで足した）ファイルを，${baseLabel} の最新より新しい版に改名してください．`
      : '  後から足した方のファイルを，既存のどの版よりも新しい版に改名してください（比べる相手が無く，どちらが後かは分からないため，下は例です）．',
  );
  const after = result.maxVersion ?? null;
  const suggested = suggestVersions(toRename.length, { after, now });
  toRename.forEach((file, i) => {
    lines.push(`    git mv ${file} ${renameVersion(file, suggested[i])}`);
  });
  lines.push(
    '  版は supabase migration new <名前> と同じ形（UTC の YYYYMMDDHHMMSS．秒まで）にし，手で切りのよい時刻を付けないでください．',
  );
  lines.push('  手元 DB に改名前の版で当てていた場合は，改名後に npm run db:sync で手元 DB を作り直してください．');
  return lines;
}

/** 引数を読む．誤りがあれば error を返す */
export function parseArgs(argv) {
  const options = { head: null, base: null, github: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--github') options.github = true;
    else if (arg === '--head' || arg === '--base') {
      const value = argv[i + 1];
      if (value === undefined || value === '' || value.startsWith('--')) {
        return { ...options, error: `${arg} に値がありません` };
      }
      options[arg.slice(2)] = value;
      i++;
    } else return { ...options, error: `知らない引数です: ${arg}` };
  }
  return options;
}

/** コミットの supabase/migrations/ 直下のファイル一覧（取れなければ例外） */
function filesAtRev(rev) {
  const out = execFileSync('git', ['ls-tree', '--name-only', `${rev}^{commit}`, '--', `${MIGRATIONS_DIR}/`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out.split('\n').filter((line) => line !== '');
}

/** 作業ツリーの supabase/migrations/ 直下のファイル一覧（ディレクトリが無ければ空） */
function filesInWorkingTree() {
  try {
    return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => `${MIGRATIONS_DIR}/${entry.name}`);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.error) {
    console.error(`[check-migrations] ${options.error}`);
    process.exitCode = 2;
    return;
  }

  let headFiles;
  try {
    headFiles = options.head ? filesAtRev(options.head) : filesInWorkingTree();
  } catch (err) {
    console.error(`[check-migrations] ${options.head ?? '作業ツリー'} のマイグレーションの一覧を取れないため，確かめられません: ${err.message.trim()}`);
    process.exitCode = 2;
    return;
  }

  let baseFiles = null;
  if (options.base) {
    try {
      baseFiles = filesAtRev(options.base);
    } catch {
      const message = `比べる相手（${options.base}）が見つからないため，版の逆転は確かめず，重なりだけを確かめます`;
      if (options.github) console.log(`::warning title=マイグレーションの版::${message}`);
      console.error(`[check-migrations] 警告: ${message}`);
    }
  }

  const result = checkMigrations({ headFiles, baseFiles });
  const label = options.head ?? '作業ツリー';
  if (result.ok) {
    const count = listMigrations(headFiles).length;
    let compared = '';
    if (result.checkedBase && result.added.length === 0) compared = `．${options.base} に無いマイグレーションはありません`;
    else if (result.checkedBase) {
      compared = `．${options.base} に無い ${result.added.length} 件は，${options.base} の最新（${result.latest?.version ?? 'なし'}）より新しい版です`;
    }
    console.error(`[check-migrations] ${label} のマイグレーション ${count} 件: 版の重なりはありません${compared}`);
    return;
  }

  if (options.github) {
    for (const dup of result.duplicates) {
      console.log(`::error title=マイグレーションの版::版 ${dup.version} が重なっています: ${dup.files.map((f) => f.file).join(', ')}`);
    }
    for (const m of result.outdated) {
      console.log(
        `::error file=${m.file},title=マイグレーションの版::${options.base} の最新の版 ${result.latest.version} 以前の版です．新しい版に改名してください`,
      );
    }
  }
  for (const line of formatReport(result, { baseLabel: options.base ?? undefined })) console.error(line);
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}

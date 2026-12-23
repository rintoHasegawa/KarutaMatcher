// CI（.github/workflows/ci.yml の db-test・smoke）で，supabase start が使うコンテナイメージを先に取得する（Issue #327）．
// npm ci 等を待つ間にバックグラウンドで取得しておき，supabase start の中での取得待ちを減らす．
//
// 使い方: nohup node scripts/ci-prefetch-images.mjs > <ログ> 2>&1 < /dev/null &
//   npm ci より前に動かすため，node: の組み込みモジュール以外に依存しない．
//
// 先読みは高速化のためだけのもので，失敗しても CI の結果に影響させない（常に終了コード 0）．
// 足りないイメージは supabase start が自分で取得する．取得の途中で supabase start が始まっても，同じイメージの取得は docker がまとめる．
import { spawn, spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// CLI の既定の取得元．supabase/postgres も postgrest/postgrest も，この下に最後の名前だけで置かれている
const REGISTRY = 'public.ecr.aws/supabase';

// ci.yml の supabase start（-x の指定）で取得されるもの．storage-api は -x で除いていても，スキーマの初期化で使われる．
// Kong も使われるが，supabase services に版が出ないため supabase start に任せる（版をここに書き写さない）
const SERVICE_NAMES = [
  'supabase/postgres',
  'supabase/storage-api',
  'supabase/realtime',
  'supabase/gotrue',
  'postgrest/postgrest',
];

const SERVICES_TIMEOUT_MS = 30_000;

/**
 * `supabase services -o json` の出力から，先に取得するイメージを決める
 * @param {string} json CLI の標準出力
 * @returns {{ images: string[], missing: string[] }} missing は版が分からなかったサービス
 */
export function imagesFromServices(json) {
  const services = JSON.parse(json);
  if (!Array.isArray(services)) throw new Error('supabase services の出力が配列ではありません');
  const images = [];
  const missing = [];
  for (const name of SERVICE_NAMES) {
    const version = services.find((service) => service?.name === name)?.local;
    if (typeof version === 'string' && /^\w[\w.-]*$/.test(version)) {
      images.push(`${REGISTRY}/${name.split('/').at(-1)}:${version}`);
    } else {
      missing.push(name);
    }
  }
  return { images, missing };
}

function log(message) {
  console.log(`${new Date().toISOString()} [ci-prefetch-images] ${message}`);
}

function readServices() {
  const result = spawnSync('supabase', ['services', '-o', 'json'], {
    encoding: 'utf8',
    timeout: SERVICES_TIMEOUT_MS,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `supabase services が失敗しました（${result.status}）: ${result.stderr.trim()}`,
    );
  }
  return result.stdout;
}

/** 1 件を取得する．失敗しても reject しない（ほかのイメージの取得を続ける） */
function pull(image) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const finish = (outcome) => {
      log(`${outcome}（${((Date.now() - startedAt) / 1000).toFixed(1)} 秒）: ${image}`);
      resolve();
    };
    const child = spawn('docker', ['pull', '--quiet', image], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    child.on('error', (err) => finish(`取得できません: ${err.message}`));
    child.on('close', (code) =>
      finish(code === 0 ? '取得しました' : `取得に失敗しました: ${code}`),
    );
  });
}

async function main() {
  const { images, missing } = imagesFromServices(readServices());
  if (missing.length > 0) log(`版が分からないため先に取得しません: ${missing.join(', ')}`);
  log(`取得を始めます: ${images.join(', ')}`);
  await Promise.all(images.map(pull));
  log('終わりました');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => log(`先に取得できません（supabase start に任せます）: ${err.message}`));
}

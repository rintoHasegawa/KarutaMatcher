# 検証プロファイル (Verify Profile)

本ファイルは KarutaMatcher の検証プロファイルである．verifier エージェント（`.claude/agents/verifier.md`）はプロジェクト固有の知識を持たず，**このファイルだけ**を頼りに検証する（`/verify`・`/implement` の Phase 1b）．
雛形は `.claude/skills/verify/profile-template.md`．本ファイルはプロジェクト所有であり `/sync-template` で上書きされない．検証中に「ここに書いていなかったせいで verifier が間違えた」ことが起きたら，その場で追記する．

## 種別・検証手段 (Target & Method)

Web アプリケーション（Next.js App Router）．ヘッドレスブラウザ（Playwright ＋ Chromium）でローカルの開発サーバー（`http://localhost:3000`）を操作する．API の確認はブラウザのリクエスト機能（`page.request`．ログイン cookie が乗る）で行う．
ヘルパーとランナーは `scripts/browser-verify/`（`session.mjs`・`run.mjs`）．

## 仕様の参照先 (Where to Find Expected Behavior)

期待される挙動は次の順で確認する（「実装がそうなっているから正しい」とはしない）．

- 機能仕様・画面構成・データ設計: `docs/04_SPEC/SPEC_01_アーキテクチャ設計.md`．認可（ロールごとに何ができるか）: `docs/04_SPEC/SPEC_02_セキュリティ・アクセス設計.md`
- 画面の文言・ラベル・ボタン名: 対象画面のコンポーネント（`src/app/(dashboard)/...`・`src/features/<機能>/components/`）．エラーメッセージは `src/constants/messages.ts`
- API の入力検証・ステータスコード: `src/app/api/<リソース>/route.ts`．入力の上限値（かるた会名 50 文字・選手名 8 文字等）は `src/constants/` の定数で確認し，推測で境界値を書かない
- 認証・リダイレクト: Next.js のミドルウェアは `src/middleware.ts` ではなく **`src/proxy.ts`**．未ログインで保護ページを開くと `/login?redirectTo=<元のパス>` へ送られる

## 検証対象の環境 (Target Environments)

- ローカルの接続先: `http://localhost:3000`（開発サーバー）・`http://127.0.0.1:54321`（ローカル Supabase）
- ローカル以外で許可する環境: **なし**
- 接続を禁止する環境（拒否リスト）: Vercel 上の staging・本番，リモートの Supabase プロジェクト（`fbgoamakfiijmcjhozzu`．MCP 経由を含む）．どんな場合もアクセスしない

※ ヘルパーは `NEXT_PUBLIC_SUPABASE_URL` と対象 URL が localhost 以外なら例外を投げる（`session.mjs` の `assertLocal`）．

## 実行コマンド (Run Command)

- シナリオの置き場所: `.browser-verify/<概要（kebab-case）>/scenario.mjs`（`.gitignore` 済み）．切り分け用の追加シナリオは同じディレクトリに `scenario-<用途>.mjs` として置いてよい
- 実行コマンド: `node scripts/browser-verify/run.mjs <シナリオのパス>`
- 出力先: `.browser-verify/<概要>/run-<日時>/`．実行ごとに別ディレクトリへ出力され，前回の証拠は上書きされない
- 出力されるもの: `result.json`（判定の一覧と `problems`）・`NN-pass.png` / `NN-fail.png`（チェックごとの全画面スクリーンショット）・`dev-server.log`（ランナーが dev サーバーを起動した場合のみ）
- ランナーの動き: ローカル Supabase の稼働を確認 → dev サーバーが無ければ起動（自分で起動したものだけ終了時に停止）→ シナリオ実行 → **成否に関わらず `verify-` で始まるデータを物理削除**して削除件数を表示する．終了コードは FAIL があれば 1，前提不備は 2

## 前提条件と確認方法 (Preconditions)

| 前提条件 | 確認方法 | 満たされない場合 |
| --- | --- | --- |
| 依存がインストール済み | `ls node_modules/playwright` | 検証不能（`npm install` を人間に案内） |
| 検証用 Chromium が導入済み | `ls ~/.cache/ms-playwright` に `chromium_headless_shell-*` がある | 検証不能（`npx playwright install --with-deps chromium` を人間に案内） |
| ローカル Supabase が起動している | `supabase status`（`Stopped services: [supabase_imgproxy_* supabase_pooler_*]` は常時出る正常な表示．API・DB が起動していればよい） | `supabase start` を実行してよい（起動に 1 分前後かかる） |
| `.env.local` がある | `ls .env.local` | 検証不能（値は人間しか知らない．`docs/02_ENV/ENV_02_環境構築手順.md`） |
| マイグレーションがローカル DB に適用済み | 今回の変更に `supabase/migrations/` の追加・変更が無ければ満たされているとみなしてよい．ある場合は，ブリーフに「適用済み」と書かれていない限り未適用とみなす | 検証不能（適用は人間に依頼する．`supabase db reset` は禁止操作） |

※ 開発サーバーの起動・停止はランナーが行う．verifier は手作業で起動しない．ランナーが「ローカル Supabase が起動していません」と言った場合のみ `supabase start` を実行して再実行する．

## 認証方法・ロール (Auth & Roles)

- 認証は Google OAuth のみで，ヘッドレスブラウザでは通せない．ヘルパー `launchLoggedIn({ role, viewport })` が，ローカル Supabase の Admin API で検証用ユーザー（`browser-verify-<role>@example.test`）を作り，magiclink の OTP を検証して得たセッションを cookie に注入したブラウザを返す（本番コードは無変更）
- `role`: `'master'`（既定）/ `'editor'` / `'viewer'` / `null`（未ログイン）．シードの「テストかるた会」（`TEST_ORG_ID` = `c0000000-0000-0000-0000-000000000001`）に指定ロールで所属する．ロールごとに別ユーザーなので，権限の確認はロールごとにセッションを分ける（`admin` ロールは用意していない）
- `viewport`: `VIEWPORTS.desktop`（1280x800，既定）/ `VIEWPORTS.mobile`（390x844）
- 認証情報の扱い: 検証用ユーザーはローカル Supabase にのみ存在する．本番・staging の資格情報は使わない．Google ログインを通る実経路は検証できないため「人間が確認すべき残り項目」に回す

## テストデータの規約 (Test Data Rules)

- 命名: 検証で作るデータ（選手・かるた会等）の名前は必ず `verify-` で始める（選手名は 8 文字以内なので `verify-1` のように収める）
- 後始末: ランナーがシナリオ終了後に，`verify-` で始まる選手・かるた会と従属レコード（対戦・休み・区分テンプレート等）を**成否に関わらず物理削除**する．画面からの削除はソフトデリートで行が残り，pre-push フック（`scripts/dump-seed.sh`）が `supabase/seed.sql` に書き出してしまうため，シナリオ内で削除して済ませない
- 触ってはいけないデータ: シードデータ（テストかるた会の既存選手・対戦・区分テンプレート）は編集・削除しない．更新系・削除系の確認は自分で作った `verify-` データに対して行う
- 削除できなかったデータ（ランナーが `⚠` を出した場合）は，報告の「後始末」に明記する
- 検証用ユーザー `browser-verify-<role>@example.test` とテストかるた会への membership はヘルパーが作ったまま残る（仕様．`seed.sql` のダンプ対象外なので混入しない）．残存を後始末漏れとして報告しなくてよい

## 待ち方・操作の癖 (Waiting & Selectors)

- 画面遷移は `router.push`（クライアント遷移）のため `networkidle` では待てない．遷移は `page.waitForURL(...)`，描画は目的の要素の `waitFor()`，一覧は「読み込み中...」が消えるのを待つ（`page.getByText('読み込み中').waitFor({ state: 'hidden' })`）．`waitForTimeout` の固定待ちは最後の手段
- セレクタは `getByRole` / `getByLabel` / `getByText` で指定する．推測で書かず，対象コンポーネントのソースでラベル・文言を確認してから書く
- 入力エラーをメッセージではなく**送信ボタンの `disabled`** で表現している画面がある（選手の登録・編集）．対象画面の実装を見て検証方法を選ぶ（`await button.isDisabled()` を assert する）
- API を直接叩くときは `x-org-id` ヘッダ（`TEST_ORG_ID`）を自分で付ける．無いと 401 になる
- 未ログインのリダイレクト先は `/login?redirectTo=<元のパス>`（クエリ付き）．`waitForURL(/\/login$/)` は一致しないので `waitForURL('**/login**')` か `new URL(page.url()).pathname === '/login'` で判定する
- 選手編集ページは URL 直打ち（ハードロード）だと「選手が見つかりません」で固まることがある（Issue #96）．検証では一覧の「編集」ボタン経由（クライアント遷移）で開く
- 初回アクセス時は dev サーバーのコンパイルで数秒かかる．タイムアウトは 15〜30 秒を目安にする

## 既知のノイズ (Known Noise)

- dev では React StrictMode のエフェクト二重実行により，ページ初回表示時に `x-org-id` 無しの API 呼び出しが 1 回 401 になる（`OrgProvider` のクリーンアップとのレース．本番ビルドでは起きない見込み．Issue #96）．`problems` に `http 401` と `Failed to load resource` が 1 組出るだけなら不具合として報告しない
- 意図したエラー応答（バリデーションの 400，権限の 403 等）は `problems` に載るが正常
- モバイル幅（390px）でヘッダーのナビが潰れて横スクロールが出るのは既知（Issue #97）．今回の変更と無関係なら「気になった点」に既知として触れるだけでよい
- Next.js のロゴ（画面左下の「N」ボタン）は dev ツールであり，スクリーンショットに写っていても崩れではない

## 禁止操作 (Prohibited Operations)

- `supabase db reset`（人間のローカルデータ・ログイン状態が消える）
- マイグレーションの適用（`supabase db push` / `supabase migration up` 等．適用は人間に依頼する）
- Supabase MCP・Vercel MCP 経由のリモート操作（`execute_sql`・`apply_migration`・デプロイ等）
- `supabase/seed.sql`・`supabase/seeds/` の編集
- 自分が起動していないプロセスの停止（人間が起動済みの dev サーバーには触らない．`pkill` 等のパターン指定の停止は禁止）
- `.browser-verify/` 以外へのファイル書き込み

## シナリオのテンプレート (Scenario Template)

`.browser-verify/<概要>/scenario.mjs` に置く．そのまま動く例:

```js
import {
  BASE_URL, TEST_ORG_ID, VIEWPORTS, assert, createReporter, launchLoggedIn,
} from '../../scripts/browser-verify/session.mjs';

const { check, finish } = createReporter(process.argv[2]);
const allProblems = [];

// ロール・画面幅ごとにブラウザを分ける．途中で落ちてもブラウザを残さないよう try/finally で閉じる
async function withBrowser(options, fn) {
  const session = await launchLoggedIn(options);
  try {
    await fn(session.page);
  } finally {
    allProblems.push(...session.problems);
    await session.browser.close();
  }
}

await withBrowser({ role: 'master' }, async (page) => {
  await check('空白のみのかるた会名は作成できずエラーが表示される', page, async () => {
    await page.goto(`${BASE_URL}/organizations`);
    await page.getByLabel('かるた会名').fill('   ');
    await page.getByRole('button', { name: 'かるた会を作成する' }).click();
    await page.getByText('かるた会名は必須です').waitFor({ timeout: 5000 });
  });
});

await withBrowser({ role: 'viewer', viewport: VIEWPORTS.mobile }, async (page) => {
  await check('viewer は API で選手を登録できない（403）', null, async () => {
    const res = await page.request.post(`${BASE_URL}/api/players`, {
      headers: { 'x-org-id': TEST_ORG_ID },
      data: { name: 'verify-x', nameKana: 'ベリファイ' },
    });
    assert(res.status() === 403, `status=${res.status()}`);
  });
  await check('モバイル幅で横方向にはみ出さない', page, async () => {
    await page.goto(`${BASE_URL}/o/${TEST_ORG_ID}/players`);
    await page.getByText('読み込み中').waitFor({ state: 'hidden' });
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    assert(scrollWidth <= clientWidth, `scrollWidth=${scrollWidth} > clientWidth=${clientWidth}`);
  });
});

await finish(allProblems);
```

ヘルパー（`scripts/browser-verify/session.mjs`）:

- `launchLoggedIn({ role, viewport })` → `{ browser, context, page, problems }`．`problems` にはコンソールエラー・ページ例外・HTTP 4xx/5xx が随時積まれる（FAIL とは同一視せず，原因を読んで判定する）
- `createReporter(outDir)` → `{ check, screenshot, finish }`
  - `check(名前, page, fn)`: `fn` が例外を投げたら FAIL．成否どちらでもスクリーンショットを残し，次のチェックへ進む．名前は「何がどうなるべきか」を書く．画面を伴わないチェック（API のみ）は `page` に `null` を渡す（スクリーンショットを省略）
  - `finish(problems)`: `result.json` を書き，FAIL があれば終了コード 1
- `assert(条件, メッセージ)`: 偽なら例外．依存は `playwright` 本体のみで `@playwright/test` の `expect` は**使えない**
- 定数: `BASE_URL`，`TEST_ORG_ID`，`VIEWPORTS.desktop` / `VIEWPORTS.mobile`
- 後始末（`verify-` データの削除・起動したサーバーの停止）はランナーが行うため，シナリオには書かない
- 診断用に意図的に例外を投げて観測値を出す場合，結果 JSON では FAIL になる．報告でその旨を明記する

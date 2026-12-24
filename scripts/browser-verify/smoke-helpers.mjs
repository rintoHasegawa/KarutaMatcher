// スモークスイート（smoke/）共通の下ごしらえ．
// 各シナリオが同じ形（ブラウザの後始末・problems の集約・待ち方）で書けるようにする．
// smoke/ の外に置いているのは，ランナーのディレクトリ指定（--all smoke）で
// シナリオとして実行されないようにするため．
import { BASE_URL, TEST_ORG_ID, createReporter, launchLoggedIn } from './session.mjs';

/** 画面遷移・API の待ち時間の上限（dev サーバーの初回コンパイルを見込む） */
export const TIMEOUT = 30_000;

/** かるた会スコープの URL を組み立てる（既定は TEST_ORG_ID のかるた会） */
export const orgUrl = (subPath = '', orgId = TEST_ORG_ID) => `${BASE_URL}/o/${orgId}${subPath}`;

/** API を直接叩くときのヘッダー（x-org-id が無いと 401 になる） */
export const apiHeaders = () => ({ 'x-org-id': TEST_ORG_ID });

/** ヘッダーのナビ項目のラベル → かるた会スコープ内のパス（src/components/layout/Header.tsx の NAV_ITEMS と対応） */
export const NAV_PATHS = {
  対戦決定: '/matches',
  対戦履歴: '/history',
  統計: '/statistics',
  選手管理: '/players',
  設定: '/settings',
  メンバー: '/members',
};

/**
 * 画面ごとの「データ取得が終わって描画された」ことを示す目印．
 * 「読み込み中...」はクライアント遷移の直後（新しい画面の描画前）には DOM に無いため，
 * それが消えるのを待つだけでは取得前の画面をそのまま合格にしてしまう．
 * そこで画面ごとに，データ有り・0 件のどちらでも出る要素を並べ，いずれかが見えるまで待つ
 * （staging はデータが薄いので 0 件表示も正常な結果として扱う）．
 * キーはかるた会スコープ内のパス（screenPath の戻り値）．未登録のパスは「読み込み中」の消滅のみで待つ．
 */
const READY_MARKERS = {
  // src/app/(dashboard)/o/[orgId]/matches/page.tsx
  '/matches': (page) => [
    page.getByRole('heading', { name: /^参加者（\d+名）$/ }),
    page.getByText('選手が登録されていません'),
  ],
  // src/features/match-history/components/MatchHistoryTable.tsx（0 件 / グループ表示 / 選手名フィルター時のフラット表示）
  '/history': (page) => [
    page.getByText('対戦履歴がありません'),
    page.getByRole('button', { name: '試合ごと' }),
    page.locator('table'),
  ],
  // src/features/match-history/components/StatisticsView.tsx
  '/statistics': (page) => [page.getByText('統計データがありません'), page.locator('table')],
  // src/app/(dashboard)/o/[orgId]/settings/page.tsx（テンプレート有り / 未設定）
  '/settings': (page) => [
    page.getByText('現在のテンプレート'),
    page.getByText('区分が設定されていません'),
  ],
  // src/features/player-management/components/PlayerTable.tsx
  '/players': (page) => [page.getByText('選手が登録されていません'), page.locator('table')],
  // src/features/member-management/components/MemberTable.tsx（0 件でもテーブルの枠は出る）/ src/app/(dashboard)/o/[orgId]/members/page.tsx（権限なしの表示）
  '/members': (page) => [
    page.locator('table'),
    page.getByText('この機能にアクセスする権限がありません'),
  ],
  // src/app/(dashboard)/organizations/OrganizationsHub.tsx
  '/organizations': (page) => [
    page.getByRole('button', { name: '入る' }),
    page.getByText('まだどのかるた会にも入っていません'),
  ],
};

/**
 * レポーターとブラウザ管理をまとめたスイートを作る．
 * @param outDir - ランナーから渡される出力先（process.argv[2]）
 * @returns check（チェック）・withBrowser（ロール別ブラウザ）・done（結果の書き出し）
 */
export function createSuite(outDir) {
  const { check, screenshot, finish } = createReporter(outDir);
  const allProblems = [];

  // ロール・画面幅ごとにブラウザを分ける．途中で落ちてもブラウザを残さないよう try/finally で閉じる
  async function withBrowser(options, fn) {
    const session = await launchLoggedIn(options);
    try {
      await fn(session.page, session);
    } finally {
      allProblems.push(...session.problems);
      await session.browser.close();
    }
  }

  return { check, screenshot, withBrowser, done: () => finish(allProblems) };
}

/** URL からかるた会スコープ内のパス（`/o/<id>` 以降）を取り出す．スコープ外の URL はパスをそのまま返す */
export function screenPath(url) {
  const { pathname } = new URL(url, BASE_URL);
  const scoped = pathname.match(/^\/o\/[^/]+(\/.*)?$/);
  return scoped ? (scoped[1] ?? '/') : pathname;
}

/** 画面に出ている取得失敗の表示（「〜に失敗しました」）の文言を集める */
export async function errorBannerTexts(page) {
  const banner = page.getByText(/に失敗しました/);
  return (await banner.count()) > 0 ? await banner.allInnerTexts() : [];
}

/**
 * データ取得が終わって描画されるまで待つ．
 * 画面ごとの目印（READY_MARKERS）が出るのを待ってから，「読み込み中...」が消えていることを確かめる．
 * @param page - 対象ページ
 * @param options.path - 目印を引くパス（既定は現在の URL から判定．`null` を渡すと目印の待ちを省略する）
 */
export async function waitLoaded(page, { path = screenPath(page.url()) } = {}) {
  const markers = path ? READY_MARKERS[path] : null;
  if (markers) {
    const ready = markers(page).reduce((acc, locator) => acc.or(locator));
    try {
      await ready.first().waitFor({ state: 'visible', timeout: TIMEOUT });
    } catch (err) {
      const banners = await errorBannerTexts(page);
      throw new Error(
        `${path} のデータ描画完了を待てませんでした` +
          `${banners.length ? `（画面のエラー表示: ${banners.join(' / ')}）` : ''}: ` +
          err.message.split('\n')[0],
      );
    }
  }
  await page.getByText('読み込み中').first().waitFor({ state: 'hidden', timeout: TIMEOUT });
}

/**
 * 画面を開いて読み込み完了まで待つ．
 * @param options.path - waitLoaded に渡す上書き（クライアント側リダイレクトがある画面等では `null` を渡す）
 */
export async function open(page, url, options = {}) {
  await page.goto(url, { timeout: TIMEOUT });
  await waitLoaded(page, { path: screenPath(url), ...options });
}

/**
 * ヘッダーのナビゲーションから画面を開く（クライアント遷移）．
 * dev サーバーでは URL 直打ちの初回表示で x-org-id 無しの API 呼び出しが 401 になることがあり
 * （StrictMode のエフェクト二重実行．Issue #96），画面が取得エラーで止まるのを避けられる．
 * クリック後は URL が切り替わるのを待ってからデータの描画完了を待つ
 * （待たないと，遷移前の画面に対して直後の判定が走ってしまう）．
 * @param options.urlPattern - URL の待ち方の上書き（既定は NAV_PATHS のパスで末尾一致）
 * @param options.path - waitLoaded に渡すパスの上書き
 */
export async function openViaNav(page, label, { urlPattern, path = NAV_PATHS[label] } = {}) {
  if (!path && !urlPattern) {
    throw new Error(`openViaNav: ナビ項目「${label}」のパスが分かりません（NAV_PATHS に追加してください）`);
  }
  await page.getByRole('link', { name: label, exact: true }).click();
  await page.waitForURL(urlPattern ?? ((url) => url.pathname.endsWith(path)), { timeout: TIMEOUT });
  await waitLoaded(page, { path });
}

/**
 * ロールで出し分ける要素（RoleGuard 配下のボタン・リンク）を数える前に，ロールに基づく描画が済むのを待つ．
 * ロールはかるた会スコープのレイアウト（サーバー）で解決され，AuthProvider からヘッダーのナビ
 * （Header.tsx）と本文の RoleGuard に同じ値で配られる．全ロールに出るナビ項目「対戦履歴」が見えれば，
 * そのロールでの描画が済んでいる．描画前に count() すると 0 件と数えて，否定の判定が確かめないまま通る（Issue #248）．
 * ※ モバイル幅ではナビがメニューに畳まれて見えないため，デスクトップ幅のブラウザで使う
 */
export async function waitRoleApplied(page) {
  await page.getByRole('link', { name: '対戦履歴', exact: true }).waitFor({ timeout: TIMEOUT });
}

// ── 対戦決定の画面の参加者（04・06・07 で共通．src/features/match-decision/components/） ──

/** 参加者の検索欄（ParticipantSearch.tsx）から，候補を押して 1 人ずつ参加者に加える */
export async function addParticipants(page, names) {
  for (const name of names) {
    await page.getByRole('combobox', { name: '参加者を検索して追加' }).fill(name);
    await page
      .getByRole('listbox', { name: '追加できる選手' })
      .getByRole('option')
      .filter({ has: page.getByText(name, { exact: true }) })
      .first()
      .click({ timeout: TIMEOUT });
  }
}

/**
 * ちょうど names の選手だけが参加者になっている表示を待つ（全員が未対戦のとき用．画面は操作しない）．
 * 人数の見出しと全員分のカードの両方を見るため，別の人が混ざっていれば通らない
 */
export async function waitParticipants(page, names) {
  await page
    .getByRole('heading', { name: `参加者（${names.length}名）`, exact: true })
    .waitFor({ timeout: TIMEOUT });
  for (const name of names) {
    // 未対戦の選手のカードにある「×」（UnmatchedSidebar.tsx）
    await page.getByRole('button', { name: `${name}を参加から外す`, exact: true }).waitFor({ timeout: TIMEOUT });
  }
}

/** 横スクロールが出ていないかを測る（判定は呼び出し側） */
export function measureOverflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
}

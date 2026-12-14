// スモーク: 統計・設定・メンバー管理をロール別に開き，導線の出方とモバイル幅の崩れを見る．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/05-screens-roles.mjs
import { BASE_URL, VIEWPORTS, assert } from '../session.mjs';
import {
  apiHeaders,
  createSuite,
  errorBannerTexts,
  measureOverflow,
  open,
  openViaNav,
  orgUrl,
  TIMEOUT,
} from '../smoke-helpers.mjs';

const { check, withBrowser, done } = createSuite(process.argv[2]);

/** ロールごとにヘッダーに出るべきナビゲーション項目（Header.tsx の NAV_ITEMS と対応） */
const NAV_BY_ROLE = {
  master: ['対戦決定', '対戦履歴', '統計', '選手管理', '設定', 'メンバー'],
  editor: ['対戦決定', '対戦履歴', '統計', '選手管理', '設定'],
  viewer: ['対戦履歴', '統計', '選手管理', '設定'],
};
const ALL_NAV = NAV_BY_ROLE.master;

// heading はページ見出し．ヘッダーのナビ項目のラベルと同じ文言なので openViaNav にも使う
const SCREENS = [
  { path: '/statistics', heading: '統計' },
  { path: '/settings', heading: '設定' },
  { path: '/history', heading: '対戦履歴' },
];

/** ナビの起点にする画面（全ロールが開ける） */
const ENTRY_PATH = '/players';

/** 5xx とアプリ由来のコンソールエラーだけを拾う（意図した 401/403 は除く） */
function serverErrors(problems) {
  return problems.filter((p) => /^http 5\d\d/.test(p) || p.startsWith('pageerror'));
}

/**
 * 画面上に取得失敗のエラーバナー（「〜の取得に失敗しました」等）が出ていないこと．
 * バナーは取得が終わってから出るため，必ずデータの描画完了を待った後に呼ぶ
 * （openViaNav / open が待ってから戻る）．
 */
async function assertNoErrorBanner(page) {
  const texts = await errorBannerTexts(page);
  assert(texts.length === 0, `エラーバナーが表示されている: ${texts.join(' / ')}`);
}

for (const [role, expectedNav] of Object.entries(NAV_BY_ROLE)) {
  await withBrowser({ role }, async (page, session) => {
    // 各画面はヘッダーのリンク（クライアント遷移）で開く．URL 直打ちの初回表示は dev の
    // StrictMode で x-org-id 無しの取得が 401 になり，取得失敗のバナーが出ることがある（Issue #96）．
    // openViaNav は URL の切り替わりとデータの描画完了まで待ってから戻る
    await open(page, orgUrl(ENTRY_PATH));
    for (const { heading } of SCREENS) {
      await check(`${role} で ${heading} 画面が 5xx・取得エラーなく表示される`, page, async () => {
        const before = serverErrors(session.problems).length;
        await openViaNav(page, heading);
        await page.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout: TIMEOUT });
        await assertNoErrorBanner(page);
        const after = serverErrors(session.problems);
        assert(after.length === before, `サーバーエラー・例外が発生: ${after.slice(before).join(' / ')}`);
      });
    }

    await check(`${role} のヘッダーには権限に応じた導線だけが出る`, page, async () => {
      const hidden = ALL_NAV.filter((label) => !expectedNav.includes(label));
      for (const label of expectedNav) {
        await page.getByRole('link', { name: label, exact: true }).waitFor({ timeout: TIMEOUT });
      }
      for (const label of hidden) {
        const count = await page.getByRole('link', { name: label, exact: true }).count();
        assert(count === 0, `${role} に「${label}」の導線が見えている`);
      }
    });
  });
}

await withBrowser({ role: 'master' }, async (page) => {
  await check('master はメンバー管理を開ける', page, async () => {
    await open(page, orgUrl('/members'));
    await page.getByRole('heading', { name: 'メンバー管理' }).waitFor({ timeout: TIMEOUT });
    await page.getByRole('heading', { name: 'メンバー一覧' }).waitFor({ timeout: TIMEOUT });
  });
});

for (const role of ['editor', 'viewer']) {
  await withBrowser({ role }, async (page) => {
    await check(`${role} はメンバー管理の API を使えない（403）`, null, async () => {
      const list = await page.request.get(`${BASE_URL}/api/members`, { headers: apiHeaders() });
      assert(list.status() === 403, `GET /api/members status=${list.status()}`);
      const invite = await page.request.post(`${BASE_URL}/api/members`, {
        headers: apiHeaders(),
        data: { email: 'verify-invite@example.test', role: 'viewer' },
      });
      assert(invite.status() === 403, `POST /api/members status=${invite.status()}`);
    });
  });
}

// モバイル幅（390px）で横スクロールが出ないこと（Issue #97 でヘッダーのメニュー化と本文のはみ出しを解消した）．
await withBrowser({ role: 'master', viewport: VIEWPORTS.mobile }, async (page) => {
  for (const { path, heading } of [...SCREENS, { path: '/players', heading: '選手一覧' }]) {
    await check(`モバイル幅(390px)で ${heading} 画面に横スクロールが出ない`, page, async () => {
      await open(page, orgUrl(path));
      const { scrollWidth, clientWidth } = await measureOverflow(page);
      assert(scrollWidth <= clientWidth, `${heading}: scrollWidth=${scrollWidth} clientWidth=${clientWidth}`);
    });
  }

  // 対戦履歴の追加画面はペアを追加すると表が出て，固定幅の列ではみ出していた（Issue #154）．
  // 既存の選手（シード・フィクスチャ）を 2 名選んでペアを 1 組作るだけで保存はしないため，DB にデータは残らない
  await check('モバイル幅(390px)で対戦履歴の追加画面にペアを追加しても横スクロールが出ない', page, async () => {
    // URL 直打ちの初回表示は選手の取得が 401 になることがあるため（Issue #96），一覧の「追加」から開く
    await open(page, orgUrl('/history'));
    await page.getByRole('link', { name: '追加', exact: true }).click();
    await page.waitForURL((url) => url.pathname.endsWith('/history/new'), { timeout: TIMEOUT });
    await page.getByRole('heading', { name: '対戦履歴を追加' }).waitFor({ timeout: TIMEOUT });

    // 選手の候補ボタンは「ペアを追加」の枠内にだけある（MatchAddForm.tsx）
    const candidates = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'ペアを追加' }) })
      .getByRole('button');
    await candidates.first().waitFor({ timeout: TIMEOUT });
    // 1 人目を選ぶと候補の並びは変わらないが，2 人目でペアが確定すると 2 名とも候補から消える
    await candidates.nth(0).click();
    await candidates.nth(1).click();
    await page.getByRole('heading', { name: '対戦ペア（1組）' }).waitFor({ timeout: TIMEOUT });

    const { scrollWidth, clientWidth } = await measureOverflow(page);
    assert(scrollWidth <= clientWidth, `対戦履歴の追加: scrollWidth=${scrollWidth} clientWidth=${clientWidth}`);

    // 全ての入力欄と削除ボタンが横方向に画面内へ収まり，操作できること
    const cardDiff = page.getByLabel('枚数差', { exact: true });
    const note = page.getByLabel('備考', { exact: true });
    const remove = page.getByRole('button', { name: 'ペアを削除' });
    for (const [label, locator] of [['枚数差', cardDiff], ['備考', note], ['削除', remove]]) {
      const box = await locator.boundingBox();
      assert(box && box.x >= 0 && box.x + box.width <= clientWidth, `${label} が画面外: ${JSON.stringify(box)}`);
    }
    await cardDiff.fill('3');
    await note.fill('verify');
    await remove.click();
    await page.getByRole('heading', { name: /^対戦ペア/ }).waitFor({ state: 'hidden', timeout: TIMEOUT });
  });
});

await done();

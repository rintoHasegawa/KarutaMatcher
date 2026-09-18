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

// モバイル幅の横はみ出しはヘッダーのナビが潰れる既知の不具合（Issue #97）．
// 今回の観測で FAIL にしてしまうと他の判定が埋もれるため，計測値を出すだけにする．
await withBrowser({ role: 'master', viewport: VIEWPORTS.mobile }, async (page) => {
  for (const { path, heading } of [...SCREENS, { path: '/players', heading: '選手一覧' }]) {
    await check(
      `[既知 Issue #97・判定しない] モバイル幅(390px)で ${heading} 画面の横幅を計測する`,
      page,
      async () => {
        await open(page, orgUrl(path));
        const { scrollWidth, clientWidth } = await measureOverflow(page);
        console.error(
          `モバイル幅 ${heading}: scrollWidth=${scrollWidth} clientWidth=${clientWidth}` +
            `${scrollWidth > clientWidth ? '（横スクロールあり: Issue #97 の既知の崩れ）' : ''}`,
        );
      },
    );
  }
});

await done();

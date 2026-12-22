// スモーク: 統計・設定・メンバー管理をロール別に開き，導線の出方とモバイル幅の崩れを見る．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/05-screens-roles.mjs
// 対戦履歴の一覧のチェックは対戦が 1 件以上あることが前提．無ければ verify- の選手で対戦を 1 件作る
// （04 に頼らず単独でも流せるようにする．staging のフィクスチャには対戦が無い．Issue #248）．
// 作った選手・対戦はランナーの後始末（cleanupVerifyData）で消える．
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

/** 対戦が無いときに作る対戦の選手（選手名は 8 文字以内．04 の verify-x / verify-y と別の名前にする） */
const HISTORY_PLAYERS = ['verify-p', 'verify-q'];

/** 今日の日付（アプリと同じくローカル時刻で求める．toISOString は UTC の日付になる．Issue #196） */
function todayLocal() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

/**
 * 対戦履歴に対戦が 1 件以上あるようにする．既にあれば何もしない（シードや 04 の対戦を使う）．
 * 無ければ verify- の選手 2 名を API で作り，今日の対戦を 1 件保存する
 * （シード・フィクスチャの選手で組むと後始末で消えずに残るため，自分で作った選手だけで組む）．
 */
async function ensureMatchExists(page) {
  const list = await page.request.get(`${BASE_URL}/api/matches`, { headers: apiHeaders() });
  assert(list.ok(), `GET /api/matches status=${list.status()}`);
  if ((await list.json()).length > 0) return;

  const ids = [];
  for (const name of HISTORY_PLAYERS) {
    const res = await page.request.post(`${BASE_URL}/api/players`, {
      headers: apiHeaders(),
      data: { name, nameKana: 'べりふぁい', rank: 'C', isGuest: false },
    });
    assert(res.ok(), `事前データ（選手 ${name}）の作成に失敗: ${res.status()}`);
    ids.push((await res.json()).id);
  }
  const date = todayLocal();
  const next = await page.request.get(`${BASE_URL}/api/matches/next-match-no?date=${date}`, { headers: apiHeaders() });
  assert(next.ok(), `GET /api/matches/next-match-no status=${next.status()}`);
  const res = await page.request.post(`${BASE_URL}/api/matches`, {
    headers: apiHeaders(),
    data: { date, matchNo: (await next.json()).matchNo, pairs: [{ player1Id: ids[0], player2Id: ids[1], note: '' }] },
  });
  assert(res.ok(), `事前データ（対戦）の作成に失敗: ${res.status()}`);
}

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

  await check('対戦履歴の一覧のチェック用に対戦が 1 件以上ある（無ければ verify- の選手で作る）', null, async () => {
    await ensureMatchExists(page);
  });

  // 対戦履歴の一覧は試合を展開すると固定幅の列の表が出てはみ出し，320px では見出し行だけでもはみ出していた（Issue #165）．
  // 640px 未満ではペアごとのカードになる．表示するだけで保存はしない
  await check('モバイル幅(390px・320px)で対戦履歴の一覧の試合を展開しても横スクロールが出ない', page, async () => {
    await open(page, orgUrl('/history'));
    // 試合の見出し行（MatchHistoryTable.tsx の MatchGroupRow．role="button" で「第N試合」を含む）
    const groupHeader = page.getByRole('button', { name: /第\d+試合/ }).first();
    await groupHeader.waitFor({ timeout: TIMEOUT });
    await groupHeader.click();
    const firstPair = page.locator('tbody tr').first();
    await firstPair.waitFor({ timeout: TIMEOUT });

    try {
      for (const width of [VIEWPORTS.mobile.width, 320]) {
        await page.setViewportSize({ width, height: VIEWPORTS.mobile.height });
        const { scrollWidth, clientWidth } = await measureOverflow(page);
        assert(scrollWidth <= clientWidth, `対戦履歴の一覧(${width}px): scrollWidth=${scrollWidth} clientWidth=${clientWidth}`);
        // カードの各項目（選手1・選手2・枚数差・備考等）が横方向に画面内へ収まること
        const boxes = await firstPair.locator('td').evaluateAll((tds) =>
          tds.map((td) => td.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => ({ x: r.x, right: r.right })),
        );
        assert(boxes.length > 0, `対戦履歴の一覧(${width}px): 展開したペアの項目が表示されていない`);
        for (const box of boxes) {
          assert(box.x >= 0 && box.right <= clientWidth, `対戦履歴の一覧(${width}px): 項目が画面外: ${JSON.stringify(box)}`);
        }
      }
    } finally {
      await page.setViewportSize(VIEWPORTS.mobile);
    }
  });

  // 選手名で絞り込んだときのフラット表は横スクロールになり，備考が枠外に隠れていた（Issue #165）．
  // 640px 未満では展開したペアと同じくカードになる．絞り込むだけで保存はしない
  await check('モバイル幅(390px・320px)で対戦履歴を選手名で絞り込んでも表がはみ出さない', page, async () => {
    await open(page, orgUrl('/history'));
    // 絞り込みに使う選手名を，展開した最初のペアの選手1から取る（データに依存しないため）
    const groupHeader = page.getByRole('button', { name: /第\d+試合/ }).first();
    await groupHeader.waitFor({ timeout: TIMEOUT });
    await groupHeader.click();
    const firstPlayerCell = page.locator('tbody tr').first().locator('td').first();
    await firstPlayerCell.waitFor({ timeout: TIMEOUT });
    // td の子は「項目名（選手1）・選手名・勝ちの印」の順（MatchHistoryTable.tsx の MatchRow）
    const playerName = (await firstPlayerCell.locator(':scope > span').nth(1).innerText()).replace('(削除済み)', '').trim();
    assert(playerName.length > 0, '絞り込みに使う選手名が取れない');

    await page.getByLabel('選手名', { exact: true }).fill(playerName);
    // 検索すると選手・対戦・休みを取り直し，その間は「読み込み中...」を出す（約 3 秒）．
    // 見出しが消えた直後の表は取り直し前のもので，そこで行をつかむと td が 0 件になる（Issue #231）．
    // 応答を待ってから「読み込み中」が消えるのを待つ．待ち受けはクリックより前に仕込む（応答を取り逃さないため）
    const matchesFetched = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/matches' && res.request().method() === 'GET',
      { timeout: TIMEOUT },
    );
    await page.getByRole('button', { name: '検索', exact: true }).click();
    await matchesFetched;
    await page.getByText('読み込み中...', { exact: true }).waitFor({ state: 'hidden', timeout: TIMEOUT });
    // フラット表示になると試合の見出し行が消える
    await page.getByRole('button', { name: /第\d+試合/ }).first().waitFor({ state: 'hidden', timeout: TIMEOUT });
    const firstRow = page.locator('tbody tr').first();
    await firstRow.waitFor({ timeout: TIMEOUT });

    try {
      for (const width of [VIEWPORTS.mobile.width, 320]) {
        await page.setViewportSize({ width, height: VIEWPORTS.mobile.height });
        const { scrollWidth, clientWidth } = await measureOverflow(page);
        assert(scrollWidth <= clientWidth, `絞り込み時の対戦履歴(${width}px): scrollWidth=${scrollWidth} clientWidth=${clientWidth}`);
        // カードの各項目（日付・試合・選手1・選手2・枚数差・備考等）が横方向に画面内へ収まること
        const boxes = await firstRow.locator('td').evaluateAll((tds) =>
          tds.map((td) => td.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => ({ x: r.x, right: r.right })),
        );
        assert(boxes.length >= 6, `絞り込み時の対戦履歴(${width}px): 表示されている項目が足りない: ${boxes.length}`);
        for (const box of boxes) {
          assert(box.x >= 0 && box.right <= clientWidth, `絞り込み時の対戦履歴(${width}px): 項目が画面外: ${JSON.stringify(box)}`);
        }
      }
    } finally {
      await page.setViewportSize(VIEWPORTS.mobile);
    }
  });
});

await done();

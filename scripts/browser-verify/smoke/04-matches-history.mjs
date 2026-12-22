// スモーク: 対戦決定と対戦履歴の正常系（薄く）．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/04-matches-history.mjs
// 検証で作った verify- の選手だけで対戦を組む（シード・フィクスチャの選手に対戦を残さない）．
import { BASE_URL, assert } from '../session.mjs';
import {
  apiHeaders,
  createSuite,
  open,
  openViaNav,
  orgUrl,
  TIMEOUT,
  waitLoaded,
  waitRoleApplied,
} from '../smoke-helpers.mjs';

const { check, withBrowser, done } = createSuite(process.argv[2]);

// 選手名は 8 文字以内（PLAYER_NAME_MAX_LENGTH）
const PLAYERS = ['verify-x', 'verify-y'];
const KANA = 'べりふぁい';
// 今日の日付はアプリと同じくローカル時刻で求める（toISOString は UTC の日付になる．Issue #196）
// ブラウザ（Playwright）のタイムゾーンは既定でこのプロセスと同じ
const now = new Date();
const today = [
  now.getFullYear(),
  String(now.getMonth() + 1).padStart(2, '0'),
  String(now.getDate()).padStart(2, '0'),
].join('-');

/** 対戦相手にする選手を API で用意する（画面側の登録は 03-players.mjs で確認済み） */
async function createPlayer(page, name) {
  const res = await page.request.post(`${BASE_URL}/api/players`, {
    headers: apiHeaders(),
    data: { name, nameKana: KANA, rank: 'C', isGuest: false },
  });
  assert(res.ok(), `事前データ作成に失敗（${name}）: ${res.status()}`);
}

/**
 * 対戦履歴の一覧の描画とロールの反映を待ってから，RoleGuard 配下の「追加」リンクを数える．
 * 見出しの表示直後に数えるとロールに基づく描画の前に 0 件と数え，viewer の否定の判定が確かめないまま通る（Issue #248）．
 * master と viewer で同じ手順を使い，master では見えることを確かめて待ち方が足りていることを担保する
 */
async function countAddLinks(page) {
  await open(page, orgUrl('/history'));
  await page.getByRole('heading', { name: '対戦履歴' }).waitFor({ timeout: TIMEOUT });
  await waitRoleApplied(page);
  return page.getByRole('link', { name: '追加', exact: true }).count();
}

await withBrowser({ role: 'master' }, async (page) => {
  await check('参加者を選んで対戦決めに進める', page, async () => {
    for (const name of PLAYERS) await createPlayer(page, name);
    await open(page, orgUrl('/matches'));
    for (const name of PLAYERS) {
      await page.getByRole('button').filter({ hasText: name }).first().click();
    }
    await page
      .getByText(new RegExp(`^${PLAYERS.length} / \\d+ 人選択中$`))
      .waitFor({ timeout: TIMEOUT });
    await page.getByRole('button', { name: '対戦決めに進む' }).click();
    await page.waitForURL((url) => url.pathname.endsWith('/matches/decide'), { timeout: TIMEOUT });
    await waitLoaded(page);
  });

  await check('「対戦を決める」でペアが組まれ，保存できる', page, async () => {
    await page.getByRole('button', { name: '対戦を決める' }).click();
    await page.getByRole('heading', { name: /対戦ペア（\d+組）/ }).waitFor({ timeout: TIMEOUT });
    await page.getByRole('button', { name: '確定・保存' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('対戦データを保存しますか？').waitFor({ timeout: TIMEOUT });
    await dialog.getByRole('button', { name: '保存' }).click();
    await page.getByText('対戦データを保存しました').waitFor({ timeout: TIMEOUT });
  });

  await check('保存した対戦が対戦履歴に表示される', page, async () => {
    // ヘッダーのリンク（クライアント遷移）で開く．dev の StrictMode では URL 直打ちの初回表示で
    // x-org-id 無しの取得が 401 になり「選手データの取得に失敗しました」で止まることがある（Issue #96）
    await openViaNav(page, '対戦履歴');
    await page.getByRole('heading', { name: '対戦履歴' }).waitFor({ timeout: TIMEOUT });
    await page.getByText(today).first().waitFor({ timeout: TIMEOUT });
  });

  // viewer の否定の判定（下の viewer のチェック）と同じ待ち方で，master には導線が見えること
  await check('master には対戦履歴の「追加」導線が見える（viewer の判定の比較）', page, async () => {
    const add = await countAddLinks(page);
    assert(add === 1, `master に対戦履歴の「追加」導線が ${add} 件`);
  });
});

await withBrowser({ role: 'viewer' }, async (page) => {
  await check('viewer は対戦履歴を閲覧でき，対戦決定の画面には入れない', page, async () => {
    const add = await countAddLinks(page);
    assert(add === 0, 'viewer に対戦履歴の「追加」導線が見えている');

    await page.goto(orgUrl('/matches'), { timeout: TIMEOUT });
    await page.waitForURL((url) => url.pathname.endsWith('/history'), { timeout: TIMEOUT });
  });
});

await done();

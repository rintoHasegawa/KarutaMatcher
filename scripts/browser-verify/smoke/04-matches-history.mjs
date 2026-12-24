// スモーク: 対戦決定と対戦履歴の正常系（薄く）．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/04-matches-history.mjs
// 検証で作った verify- の選手だけで対戦を組む（最初から入っている選手には対戦を付けない）．
import { BASE_URL, assert } from '../session.mjs';
import {
  addParticipants,
  apiHeaders,
  createSuite,
  open,
  openViaNav,
  orgUrl,
  TIMEOUT,
  waitParticipants,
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
  await check('以前の URL（/matches/decide）を開くと対戦決定の画面に移り，参加者を選ぶと対戦を決められる', page, async () => {
    for (const name of PLAYERS) await createPlayer(page, name);
    await open(page, orgUrl('/matches/decide'), { path: '/matches' });
    await page.waitForURL((url) => url.pathname.endsWith('/matches'), { timeout: TIMEOUT });
    await addParticipants(page, PLAYERS);
    await waitParticipants(page, PLAYERS);
    assert(
      await page.getByRole('button', { name: '対戦を決める' }).isEnabled(),
      '参加者を 2 人選んでも「対戦を決める」を押せない',
    );
  });

  await check('「対戦を決める」でペアが組まれ，保存できる', page, async () => {
    await page.getByRole('button', { name: '対戦を決める' }).click();
    await page.getByRole('heading', { name: /対戦ペア（\d+組）/ }).waitFor({ timeout: TIMEOUT });
    await page.getByRole('button', { name: '確定・保存' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('対戦データを保存しますか？').waitFor({ timeout: TIMEOUT });
    // 確認に出た日付・試合番号のとおりに保存した表示が出る（SavedMatchNotice.tsx）
    const [target] = (await dialog.innerText()).match(/\d{4}-\d{2}-\d{2} 第\d+試合/) ?? [];
    assert(target, `確認に日付と試合番号が無い: ${await dialog.innerText()}`);
    await dialog.getByRole('button', { name: '保存' }).click();
    await page
      .getByRole('status')
      .filter({ hasText: `対戦データを保存しました（${target}）` })
      .waitFor({ timeout: TIMEOUT });
    // 参加者は次の試合のために残り，ペアだけが空になる
    await waitParticipants(page, PLAYERS);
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

    // 以前の URL（/matches/decide）からも，/matches を経て対戦履歴へ移る．移る前に出欠を取得しない（Issue #340）
    const attendanceRequests = [];
    page.on('request', (req) => {
      const { pathname } = new URL(req.url());
      if (pathname === '/api/attendance-sheets/day') attendanceRequests.push(`${req.method()} ${pathname}`);
    });
    for (const path of ['/matches', '/matches/decide']) {
      await page.goto(orgUrl(path), { timeout: TIMEOUT });
      await page.waitForURL((url) => url.pathname.endsWith('/history'), { timeout: TIMEOUT });
    }
    assert(attendanceRequests.length === 0, `viewer で出欠を取得している: ${attendanceRequests.join(', ')}`);
  });
});

await done();

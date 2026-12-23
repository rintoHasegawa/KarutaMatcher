// スモーク: 選手管理（一覧・登録・編集・削除と viewer の権限）．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/03-players.mjs
import { BASE_URL, assert } from '../session.mjs';
import {
  apiHeaders,
  createSuite,
  open,
  orgUrl,
  TIMEOUT,
  waitLoaded,
  waitRoleApplied,
} from '../smoke-helpers.mjs';

const { check, withBrowser, done } = createSuite(process.argv[2]);

const KANA = 'べりふぁい';
const LIST_URL = orgUrl('/players');

/** /api/players への POST 回数を数える（連打で二重送信されないことの確認用．PR #99 の回帰） */
function countPosts(page) {
  const counts = { POST: 0 };
  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/players') counts.POST++;
  });
  return counts;
}

const rowCount = (page, name) => page.getByRole('row').filter({ hasText: name }).count();

/** 送信ボタンを同一ティックで 2 回クリックする（disabled なら実クリック同様に何も起きない） */
const doubleClickSubmit = (page) =>
  page.evaluate(() => {
    const button = document.querySelector('form button[type="submit"]');
    button.click();
    button.click();
  });

async function waitForList(page) {
  await page.waitForURL((url) => url.pathname.endsWith('/players'), { timeout: TIMEOUT });
  await waitLoaded(page);
}

/**
 * 一覧の描画とロールの反映を待ってから，ロールで出し分ける導線（「選手を登録」・選手名の編集リンク・行の「削除」）を数える．
 * 描画前に数えると 0 件になり，viewer の否定の判定が確かめないまま通る（Issue #248）．
 * master と viewer で同じ手順を使い，master では見えることを確かめて待ち方が足りていることを担保する．
 * 行が 0 件だと編集・削除の導線が 0 件なのは当然になるため，選手の行があることも返す（実行用の会に最初から入っている選手がいる）
 */
async function countRoleGatedControls(page) {
  await waitForList(page);
  await page.getByRole('heading', { name: '選手一覧' }).waitFor({ timeout: TIMEOUT });
  await waitRoleApplied(page);
  return {
    register: await page.getByRole('button', { name: '選手を登録', exact: true }).count(),
    edit: await page.locator('tbody a[href$="/edit"]').count(),
    del: await page.getByRole('button', { name: '削除', exact: true }).count(),
    // 見出し行（thead）を除いた選手の行
    rows: await page.locator('tbody tr').count(),
  };
}

await withBrowser({ role: 'master' }, async (page) => {
  const counts = countPosts(page);

  await check('選手一覧が表示される', page, async () => {
    await open(page, LIST_URL);
    await page.getByRole('heading', { name: '選手一覧' }).waitFor({ timeout: TIMEOUT });
    await page.getByRole('button', { name: '選手を登録' }).waitFor({ timeout: TIMEOUT });
  });

  // viewer の否定の判定（下の viewer のチェック）と同じ待ち方で，master には導線が見えること
  await check('master には一覧の描画後に「選手を登録」と行の編集・削除の導線が見える（viewer の判定の比較）', page, async () => {
    await open(page, LIST_URL);
    const { register, edit, del, rows } = await countRoleGatedControls(page);
    assert(rows > 0, '選手の行が 0 件（比較に使う選手がいない）');
    assert(register === 1, `「選手を登録」が ${register} 件`);
    assert(edit === rows, `選手名の編集リンクが ${edit} 件（選手の行 ${rows} 件）`);
    assert(del === rows, `「削除」が ${del} 件（選手の行 ${rows} 件）`);
  });

  await check('選手を登録すると一覧に 1 行だけ追加される（連打しても POST は 1 回）', page, async () => {
    counts.POST = 0;
    await open(page, LIST_URL);
    await page.getByRole('button', { name: '選手を登録' }).click();
    await page.waitForURL((url) => url.pathname.endsWith('/players/new'), { timeout: TIMEOUT });
    await page.getByLabel('名前', { exact: true }).fill('verify-1');
    await page.getByLabel('よみ（ひらがな）').fill(KANA);
    await page.waitForFunction(
      () => !document.querySelector('form button[type="submit"]').disabled,
      null,
      { timeout: TIMEOUT },
    );
    await doubleClickSubmit(page);
    await waitForList(page);
    assert(counts.POST === 1, `POST 回数=${counts.POST}`);
    assert((await rowCount(page, 'verify-1')) === 1, '一覧の verify-1 が 1 行でない');
  });

  await check('選手を編集すると変更が一覧に反映される', page, async () => {
    await open(page, LIST_URL);
    const row = page.getByRole('row').filter({ hasText: 'verify-1' });
    await row.getByRole('link', { name: 'verify-1', exact: true }).click();
    await page.waitForURL((url) => url.pathname.endsWith('/edit'), { timeout: TIMEOUT });
    await page.getByRole('button', { name: '更新' }).waitFor({ timeout: TIMEOUT });
    await page.getByLabel('名前', { exact: true }).fill('verify-2');
    await page.getByRole('button', { name: '更新' }).click();
    await waitForList(page);
    assert((await rowCount(page, 'verify-2')) === 1, '更新後の verify-2 が 1 行でない');
    assert((await rowCount(page, 'verify-1')) === 0, '更新前の verify-1 が残っている');
  });

  await check('選手を削除すると一覧から消える', page, async () => {
    await open(page, LIST_URL);
    const row = page.getByRole('row').filter({ hasText: 'verify-2' });
    await row.getByRole('button', { name: '削除' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('heading', { name: '選手の削除' }).waitFor({ timeout: TIMEOUT });
    // 一覧側にも「削除」ボタンがあるため，ダイアログ内に絞って押す
    await dialog.getByRole('button', { name: '削除' }).click();
    await page
      .getByRole('row')
      .filter({ hasText: 'verify-2' })
      .first()
      .waitFor({ state: 'detached', timeout: TIMEOUT });
    assert((await rowCount(page, 'verify-2')) === 0, '削除した verify-2 が一覧に残っている');
  });

  await check('名前が未入力・8 文字超のときは登録ボタンが無効のまま', page, async () => {
    await page.goto(orgUrl('/players/new'), { timeout: TIMEOUT });
    const button = page.getByRole('button', { name: '登録' });
    await button.waitFor({ timeout: TIMEOUT });
    assert(await button.isDisabled(), '未入力でボタンが有効になっている');
    await page.getByLabel('よみ（ひらがな）').fill(KANA);
    await page.getByLabel('名前', { exact: true }).fill('verify-123'); // 10 文字
    await page.getByText('8文字以内で入力してください').waitFor({ timeout: TIMEOUT });
    assert(await button.isDisabled(), '8 文字超でもボタンが有効になっている');
  });
});

await withBrowser({ role: 'viewer' }, async (page) => {
  await check('viewer は選手の登録画面に入れず一覧へ戻される', page, async () => {
    await page.goto(orgUrl('/players/new'), { timeout: TIMEOUT });
    // 戻された一覧の描画とロールの反映を待ってから数える（countRoleGatedControls が URL の切り替わりから待つ）
    const { register } = await countRoleGatedControls(page);
    assert(register === 0, 'viewer に「選手を登録」ボタンが見えている');
  });

  await check('viewer は API でも選手を登録できない（403）', null, async () => {
    const res = await page.request.post(`${BASE_URL}/api/players`, {
      headers: apiHeaders(),
      data: { name: 'verify-v', nameKana: KANA, rank: 'C', isGuest: false },
    });
    assert(res.status() === 403, `status=${res.status()}`);
  });

  await check('viewer でも選手一覧は閲覧できる（編集・削除の導線は出ない）', page, async () => {
    await open(page, LIST_URL);
    const { edit, del, rows } = await countRoleGatedControls(page);
    // 行が無いと編集・削除の導線が 0 件なのは当然になり，確かめたことにならない
    assert(rows > 0, '選手の行が 0 件（閲覧できていない）');
    assert(edit === 0, `viewer に選手名の編集リンクが ${edit} 件見えている`);
    assert(del === 0, `viewer に削除ボタンが ${del} 件見えている`);
  });
});

await done();

// スモーク: かるた会ハブ（表示・かるた会へ入る・作成できないこと・所属 0 件の案内）．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/02-organizations.mjs
import { BASE_URL, TEST_ORG_ID, assert, verifyOrgName } from '../session.mjs';
import { createSuite, open, TIMEOUT } from '../smoke-helpers.mjs';

const { check, withBrowser, done } = createSuite(process.argv[2]);

const HUB_URL = `${BASE_URL}/organizations`;
const ORGS_API_URL = `${BASE_URL}/api/organizations`;
// 万一作られてしまっても，ランナーの後始末で消えるよう実行 ID を入れる
const NEW_ORG_NAME = verifyOrgName('かるた会');

/** ログイン中のユーザーが所属するかるた会の一覧を API で取る */
async function fetchOrganizations(page) {
  const res = await page.request.get(ORGS_API_URL);
  assert(res.ok(), `GET /api/organizations status=${res.status()}`);
  return res.json();
}

await withBrowser({ role: 'master' }, async (page) => {
  await check('かるた会ハブに所属するかるた会が一覧表示される', page, async () => {
    await open(page, HUB_URL);
    await page.getByRole('heading', { name: 'かるた会', exact: true }).waitFor({ timeout: TIMEOUT });
    const count = await page.getByRole('button', { name: '入る' }).count();
    assert(count >= 1, `所属するかるた会が 0 件（「入る」ボタン数=${count}）`);
  });

  await check('かるた会を作る入力欄・ボタンは無い（作成は運営だけが行う）', page, async () => {
    await open(page, HUB_URL);
    // 一覧が描画される前に数えると 0 件で確かめないまま通るため，「入る」が出るのを待つ
    await page.getByRole('button', { name: '入る' }).first().waitFor({ timeout: TIMEOUT });
    const inputs = await page.getByRole('textbox').count();
    assert(inputs === 0, `入力欄が残っている（${inputs} 個）`);
    const buttons = await page.getByRole('button', { name: /作成/ }).count();
    assert(buttons === 0, `作成のボタンが残っている（${buttons} 個）`);
  });

  await check('ログイン済みでも API からかるた会を作れない（403）', null, async () => {
    const before = await fetchOrganizations(page);
    const res = await page.request.post(ORGS_API_URL, { data: { orgName: NEW_ORG_NAME } });
    assert(res.status() === 403, `POST /api/organizations status=${res.status()}`);
    const after = await fetchOrganizations(page);
    assert(after.length === before.length, `所属が増えた: ${before.length} → ${after.length}`);
  });

  await check('一覧の「入る」でかるた会スコープの対戦画面へ入れる', page, async () => {
    const org = (await fetchOrganizations(page)).find((o) => o.id === TEST_ORG_ID);
    assert(org, `検証用のかるた会（${TEST_ORG_ID}）が一覧に無い`);
    await open(page, HUB_URL);
    const row = page
      .locator('li')
      .filter({ has: page.getByText(org.name, { exact: true }) })
      .first();
    await row.getByRole('button', { name: '入る' }).click();
    await page.waitForURL(`**/o/${TEST_ORG_ID}/matches`, { timeout: TIMEOUT });
  });

  // 検証用ユーザーは必ずかるた会に所属するため，一覧の応答だけを 0 件に差し替えて表示を確かめる
  await check('所属が 0 件なら招待の依頼と運営への連絡を案内する', page, async () => {
    await page.route(ORGS_API_URL, (route) => route.fulfill({ json: [] }));
    try {
      await open(page, HUB_URL);
      await page.getByText('まだどのかるた会にも入っていません').waitFor({ timeout: TIMEOUT });
      await page.getByText(/先生や代表の人に.*招待してもらって/).waitFor({ timeout: TIMEOUT });
      const contacts = await page.locator('a[href^="mailto:"]').count();
      assert(contacts === 1, `運営の連絡先のリンク数=${contacts}`);
    } finally {
      await page.unroute(ORGS_API_URL);
    }
  });
});

await done();

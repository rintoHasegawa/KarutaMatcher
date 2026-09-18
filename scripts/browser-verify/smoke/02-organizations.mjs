// スモーク: かるた会ハブ（表示・作成・作成後の遷移）．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/02-organizations.mjs
import { BASE_URL, assert } from '../session.mjs';
import { createSuite, open, TIMEOUT } from '../smoke-helpers.mjs';

const { check, withBrowser, done } = createSuite(process.argv[2]);

const HUB_URL = `${BASE_URL}/organizations`;
const NEW_ORG_NAME = 'verify-かるた会';

await withBrowser({ role: 'master' }, async (page) => {
  await check('かるた会ハブに所属するかるた会が一覧表示される', page, async () => {
    await open(page, HUB_URL);
    await page.getByRole('heading', { name: 'かるた会', exact: true }).waitFor({ timeout: TIMEOUT });
    const count = await page.getByRole('button', { name: '入る' }).count();
    assert(count >= 1, `所属するかるた会が 0 件（「入る」ボタン数=${count}）`);
  });

  await check('空白のみのかるた会名は作成できずエラーが表示される', page, async () => {
    await open(page, HUB_URL);
    await page.getByLabel('かるた会名').fill('   ');
    await page.getByRole('button', { name: 'かるた会を作成する' }).click();
    await page.getByText('かるた会名は必須です').waitFor({ timeout: TIMEOUT });
    assert(new URL(page.url()).pathname === '/organizations', `遷移してしまった: ${page.url()}`);
  });

  await check('かるた会を作成すると対戦画面へ遷移し，一覧にマスターとして並ぶ', page, async () => {
    await open(page, HUB_URL);
    await page.getByLabel('かるた会名').fill(NEW_ORG_NAME);
    await page.getByRole('button', { name: 'かるた会を作成する' }).click();
    await page.waitForURL(/\/o\/[0-9a-f-]{36}\/matches$/, { timeout: TIMEOUT });

    await open(page, HUB_URL);
    const row = page.locator('li').filter({ hasText: NEW_ORG_NAME }).first();
    await row.waitFor({ timeout: TIMEOUT });
    const text = await row.innerText();
    assert(text.includes('マスター'), `ロール表示が想定外: ${text}`);
  });

  await check('一覧の「入る」でかるた会スコープの対戦画面へ入れる', page, async () => {
    await open(page, HUB_URL);
    const row = page.locator('li').filter({ hasText: NEW_ORG_NAME }).first();
    await row.getByRole('button', { name: '入る' }).click();
    await page.waitForURL(/\/o\/[0-9a-f-]{36}\/matches$/, { timeout: TIMEOUT });
  });
});

await done();

// スモーク: 認証・リダイレクト・ヘルスチェック（local / staging 共通）．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/01-auth.mjs
import { BASE_URL, assert, verifyOrgName } from '../session.mjs';
import { apiHeaders, createSuite, orgUrl, TIMEOUT } from '../smoke-helpers.mjs';

const { check, withBrowser, done } = createSuite(process.argv[2]);

const currentUrl = (page) => new URL(page.url());

await withBrowser({ role: null }, async (page) => {
  await check('未ログインで /organizations を開くと /login?redirectTo=/organizations へ送られる', page, async () => {
    await page.goto(`${BASE_URL}/organizations`, { timeout: TIMEOUT });
    await page.waitForURL('**/login**', { timeout: TIMEOUT });
    const url = currentUrl(page);
    assert(url.pathname === '/login', `pathname=${url.pathname}`);
    assert(
      url.searchParams.get('redirectTo') === '/organizations',
      `redirectTo=${url.searchParams.get('redirectTo')}`,
    );
    await page.getByRole('button', { name: /Google/ }).waitFor({ timeout: TIMEOUT });
  });

  await check('未ログインでかるた会スコープの画面を開くと元のパス付きで /login へ送られる', page, async () => {
    await page.goto(orgUrl('/players'), { timeout: TIMEOUT });
    await page.waitForURL('**/login**', { timeout: TIMEOUT });
    const url = currentUrl(page);
    assert(url.pathname === '/login', `pathname=${url.pathname}`);
    assert(
      url.searchParams.get('redirectTo')?.endsWith('/players'),
      `redirectTo=${url.searchParams.get('redirectTo')}`,
    );
  });

  await check('未ログインの API は 401 を返す（選手一覧・かるた会作成）', null, async () => {
    const players = await page.request.get(`${BASE_URL}/api/players`, { headers: apiHeaders() });
    assert(players.status() === 401, `GET /api/players status=${players.status()}`);
    const orgs = await page.request.post(`${BASE_URL}/api/organizations`, {
      data: { orgName: verifyOrgName('未ログイン') },
    });
    assert(orgs.status() === 401, `POST /api/organizations status=${orgs.status()}`);
  });

  // Google を通らない磁気リンクではセッションを張れない（サーバー生成の magiclink は
  // implicit フローで #access_token を返し，/auth/callback が待つ ?code= が付かない）ため，
  // ここでは「不正・期限切れのコールバックが安全にログイン画面へ戻る」ことだけを確認する．
  await check('/auth/callback は code が無いと /login?error=auth へ戻す', page, async () => {
    await page.goto(`${BASE_URL}/auth/callback`, { timeout: TIMEOUT });
    await page.waitForURL('**/login**', { timeout: TIMEOUT });
    const url = currentUrl(page);
    assert(url.pathname === '/login', `pathname=${url.pathname}`);
    assert(url.searchParams.get('error') === 'auth', `error=${url.searchParams.get('error')}`);
  });

  await check('/auth/callback は無効な code でも /login?error=auth へ戻す', page, async () => {
    await page.goto(`${BASE_URL}/auth/callback?code=verify-invalid-code`, { timeout: TIMEOUT });
    await page.waitForURL('**/login**', { timeout: TIMEOUT });
    const url = currentUrl(page);
    assert(url.searchParams.get('error') === 'auth', `error=${url.searchParams.get('error')}`);
  });

  await check('/api/health は認証不要で稼働中のコミットと環境名だけを返す', null, async () => {
    const res = await page.request.get(`${BASE_URL}/api/health`);
    assert(res.status() === 200, `status=${res.status()}`);
    const body = await res.json();
    const keys = Object.keys(body).sort();
    assert(keys.join(',') === 'commit,env', `返却キー=${keys.join(',')}`);
    assert(body.commit === null || /^[0-9a-f]{7,40}$/.test(body.commit), `commit=${body.commit}`);
  });
});

await withBrowser({ role: 'master' }, async (page) => {
  await check('ログイン済みで /login を開くとかるた会一覧ハブへ送られる', page, async () => {
    await page.goto(`${BASE_URL}/login`, { timeout: TIMEOUT });
    await page.waitForURL('**/organizations', { timeout: TIMEOUT });
    assert(currentUrl(page).pathname === '/organizations', `pathname=${currentUrl(page).pathname}`);
  });
});

await done();

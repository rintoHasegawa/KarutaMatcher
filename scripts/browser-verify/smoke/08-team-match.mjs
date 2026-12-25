// スモーク: 団体戦の正常系（対戦決定でまとめて保存 → 履歴の表示 → 編集 → 解除．Issue #401）．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/08-team-match.mjs
// 対戦決定の下書きは会ごとに 1 行で，TEST_ORG_ID の下書きには前のシナリオの内容が残っている．
// 組数と試合番号も固定したいため，専用のかるた会を毎回作って使う（ランナーの後始末で会ごと消える）．
import { adminClient, assert, createVerifyOrg } from '../session.mjs';
import {
  addParticipants,
  createSuite,
  open,
  openViaNav,
  orgUrl,
  TIMEOUT,
  waitLoaded,
  waitParticipants,
  waitRoleApplied,
} from '../smoke-helpers.mjs';

const { check, withBrowser, done } = createSuite(process.argv[2]);

// 選手名は 8 文字以内（PLAYER_NAME_MAX_LENGTH）．6 人 = 3 組にして，団体戦 2 組と個人戦 1 組に分ける
const PLAYERS = [...'ghijkl'].map((c) => `verify-${c}`);
const TEAMS = ['検証紅', '検証白'];
const RENAMED_TEAMS = ['検証青', '検証黄'];
const teamTitle = ([team1, team2]) => `${team1} vs ${team2}`;

/** 専用のかるた会と選手を DB に作り，会の id を返す */
async function createOrg() {
  const id = await createVerifyOrg('団体戦');
  const { error } = await adminClient().from('players').insert(
    PLAYERS.map((name) => ({ org_id: id, name, name_kana: 'べりふぁい', rank: 'C' })),
  );
  if (error) throw new Error(`選手の作成に失敗: ${error.message}`);
  return id;
}

const orgId = await createOrg();

// ── 画面の読み取り（表の構造やクラス名に頼らず，見えている文字の並びだけで判定する） ──

/** 文字の並びに出てくる選手名を 2 人ずつ組にし，「左 vs 右」の形で返す（組の順は問わないので並べ替える） */
function pairsIn(text) {
  const names = text.match(new RegExp(PLAYERS.join('|'), 'g')) ?? [];
  const pairs = [];
  for (let i = 0; i < names.length; i += 2) pairs.push(names.slice(i, i + 2).join(' vs '));
  return pairs.sort();
}

/**
 * 団体戦（チーム名の見出しの下）と個人戦（「個人戦」の見出しの下）に出ている組を読む．
 * 対戦履歴の展開した試合と，試合の編集画面のどちらも，団体戦 → 個人戦の順に並ぶ
 */
async function readGroups(page, teams) {
  const text = await page.locator('main').innerText();
  const start = text.indexOf(teamTitle(teams));
  if (start < 0) return null;
  const [team, ...individual] = text.slice(start).split(/^\s*個人戦/m);
  return { team: pairsIn(team), individual: pairsIn(individual.join('\n')) };
}

/** 読み取った内容が期待どおりになるまで待つ（保存後の取り直しで表示が入れ替わるため） */
async function waitUntilEqual(page, read, expected, label) {
  const want = JSON.stringify(expected);
  const deadline = Date.now() + TIMEOUT;
  let shown;
  do {
    shown = JSON.stringify(await read());
    if (shown === want) return;
    await page.waitForTimeout(200);
  } while (Date.now() < deadline);
  throw new Error(`${label}が違う（表示: ${shown}，期待: ${want}）`);
}

const waitGroups = (page, teams, { team, individual }) =>
  waitUntilEqual(
    page,
    () => readGroups(page, teams),
    { team: [...team].sort(), individual: [...individual].sort() },
    `団体戦「${teamTitle(teams)}」と個人戦の組`,
  );

// ── 対戦履歴・試合の編集画面の操作 ──

/** 対戦履歴の第1試合の行（押すと開閉する見出し） */
const matchRow = (page) => page.getByRole('button').filter({ hasText: '第1試合' });

/** 対戦履歴を開き直して，第1試合を展開する */
async function openHistoryExpanded(page) {
  await open(page, orgUrl('/history', orgId));
  await matchRow(page).click({ timeout: TIMEOUT });
}

const waitEditScreen = (page) =>
  page.getByRole('heading', { name: /第1試合の編集/ }).waitFor({ timeout: TIMEOUT });

/** 対戦履歴の「編集」から試合の編集画面を開く */
async function openEdit(page) {
  await open(page, orgUrl('/history', orgId));
  await page.getByRole('link', { name: '編集', exact: true }).click({ timeout: TIMEOUT });
  await waitEditScreen(page);
}

/** ペアを選ぶチェックボックス（対戦決定と編集画面で共通） */
const pairCheckbox = (page, pair) =>
  page.getByRole('checkbox', { name: new RegExp(pair.replace(' vs ', '\\s*vs\\s*')) });

async function fillTeamNames(page, [team1, team2]) {
  await page.getByLabel('チームA の名前').fill(team1, { timeout: TIMEOUT });
  await page.getByLabel('チームB の名前').fill(team2, { timeout: TIMEOUT });
}

/**
 * 対戦履歴の一覧の描画とロールの反映を待ってから，「編集」リンクを数える（待たないと 0 件と数える．Issue #248）．
 * master と viewer で同じ手順を使い，master では見えることを確かめて待ち方が足りていることを担保する
 */
async function countEditLinks(page) {
  await openHistoryExpanded(page);
  await page.getByText(teamTitle(RENAMED_TEAMS)).first().waitFor({ timeout: TIMEOUT });
  await waitRoleApplied(page);
  return page.getByRole('link', { name: '編集', exact: true }).count();
}

// 対戦決定で決まった 3 組（「左 vs 右」）．はじめは first・second を団体戦，third を個人戦にする
let first;
let second;
let third;

await withBrowser({ role: 'master', orgId }, async (page) => {
  await check('対戦決定で 2 組を団体戦にまとめて保存できる', page, async () => {
    await open(page, orgUrl('/matches', orgId));
    await addParticipants(page, PLAYERS);
    await waitParticipants(page, PLAYERS);
    await page.getByRole('button', { name: '対戦を決める' }).click();
    await page.getByRole('button', { name: '団体戦を作る' }).click({ timeout: TIMEOUT });

    await page.getByRole('checkbox').nth(2).waitFor({ timeout: TIMEOUT });
    const labels = await page.getByRole('checkbox').locator('xpath=ancestor::label').allInnerTexts();
    const pairs = labels.flatMap(pairsIn);
    assert(pairs.length === 3, `団体戦に選べる組が 3 組でない: ${pairs.join(' / ')}`);
    [first, second, third] = pairs;

    await fillTeamNames(page, TEAMS);
    await pairCheckbox(page, first).check();
    await pairCheckbox(page, second).check();
    await page.getByRole('button', { name: '団体戦にまとめる' }).click();
    // 団体戦の枠ができてから保存する
    await page.getByRole('button', { name: '団体戦を解除' }).waitFor({ timeout: TIMEOUT });

    await page.getByRole('button', { name: '確定・保存' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click({ timeout: TIMEOUT });
    await page
      .getByRole('status')
      .filter({ hasText: '対戦データを保存しました' })
      .waitFor({ timeout: TIMEOUT });
  });

  await check('対戦履歴に，団体戦の 2 組と個人戦の 1 組に分かれて表示される', page, async () => {
    await openViaNav(page, '対戦履歴');
    await matchRow(page).filter({ hasText: '団体戦1' }).click({ timeout: TIMEOUT });
    await waitGroups(page, TEAMS, { team: [first, second], individual: [third] });
  });

  await check('編集画面でチーム名を変え，ペアを 1 組ずつ出し入れして保存できる', page, async () => {
    await openEdit(page);
    await waitGroups(page, TEAMS, { team: [first, second], individual: [third] });
    await page.getByRole('button', { name: '変更', exact: true }).click();
    await fillTeamNames(page, RENAMED_TEAMS);
    await pairCheckbox(page, first).uncheck();
    await pairCheckbox(page, third).check();
    const save = page.getByRole('button', { name: '変更を保存' });
    await save.click();
    // 保存できるとフォームが閉じる（失敗すると開いたまま理由が出る）
    await save.waitFor({ state: 'hidden', timeout: TIMEOUT });
    await waitGroups(page, RENAMED_TEAMS, { team: [second, third], individual: [first] });
  });

  await check('変えた内容は，編集画面を再読み込みしても，対戦履歴でも残っている', page, async () => {
    const expected = { team: [second, third], individual: [first] };
    await page.reload({ timeout: TIMEOUT });
    await waitLoaded(page);
    await waitEditScreen(page);
    await waitGroups(page, RENAMED_TEAMS, expected);
    await openHistoryExpanded(page);
    await waitGroups(page, RENAMED_TEAMS, expected);
  });

  // viewer の否定の判定（下）と同じ待ち方で，master には導線が見えること
  await check('master には団体戦のある試合の「編集」導線が見える（viewer の判定の比較）', page, async () => {
    const count = await countEditLinks(page);
    assert(count === 1, `master に「編集」導線が ${count} 件`);
  });

  await withBrowser({ role: 'viewer', orgId }, async (viewer) => {
    await check('viewer は団体戦を閲覧できるが，「編集」導線は出ない', viewer, async () => {
      const count = await countEditLinks(viewer);
      assert(count === 0, `viewer に「編集」導線が ${count} 件見えている`);
      await waitGroups(viewer, RENAMED_TEAMS, { team: [second, third], individual: [first] });
    });
  });

  await check('団体戦を解除すると，3 組とも個人の対戦として残る', page, async () => {
    await openEdit(page);
    await page.getByRole('button', { name: '団体戦を解除' }).click({ timeout: TIMEOUT });
    const dialog = page.getByRole('dialog');
    await dialog.getByText(teamTitle(RENAMED_TEAMS)).waitFor({ timeout: TIMEOUT });
    await dialog.getByRole('button', { name: '解除', exact: true }).click();
    await page.getByRole('button', { name: '団体戦を解除' }).waitFor({ state: 'hidden', timeout: TIMEOUT });

    await openHistoryExpanded(page);
    await waitUntilEqual(
      page,
      async () => pairsIn(await page.locator('main').innerText()),
      [first, second, third].sort(),
      '解除した後の組',
    );
    // 組が出た後に見る（一覧の描画前に数えると，確かめないまま通る）
    const badge = await matchRow(page).filter({ hasText: '団体戦' }).count();
    assert(badge === 0, '解除した後も，対戦履歴に団体戦の印が出ている');
    assert((await readGroups(page, RENAMED_TEAMS)) === null, '解除した後も，対戦履歴にチーム名が出ている');
  });
});

await done();

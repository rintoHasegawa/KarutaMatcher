// スモーク: 共同編集（対戦決定の下書きの共有・在席表示．Issue #320）．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/07-collab.mjs
// master と editor（別々のユーザー）のブラウザを同時に開き，片方の操作がもう片方に反映されることを確かめる．
// 反映を待つ側の画面は操作も再読み込みもしない（取り直しで偶然通らないように）．
// 通知を取りこぼさないよう，互いの在席表示が出てから（= 両方が Realtime に参加してから）操作する．
//
// 下書きは会ごとに 1 行で，TEST_ORG_ID の下書きには開発者の作業中のものがありうる．行だけを消すと
// version が 1 に戻り，開いたままの画面が新しい内容を古いと誤る．そのため専用のかるた会を毎回作って使う．
// 会は verify- で始まるため，ランナーの後始末（cleanupVerifyData）で選手・下書きごと消える．
import { adminClient, assert } from '../session.mjs';
import {
  createSuite,
  open,
  openViaNav,
  orgUrl,
  TIMEOUT,
  waitLoaded,
} from '../smoke-helpers.mjs';

const { check, withBrowser, done } = createSuite(process.argv[2]);

const ORG_NAME = 'verify-共同編集';
// 選手名は 8 文字以内（PLAYER_NAME_MAX_LENGTH）
const MASTER_PICKS = ['verify-s', 'verify-t'];
const EDITOR_PICKS = ['verify-u', 'verify-w'];
const PLAYERS = [...MASTER_PICKS, ...EDITOR_PICKS];

/** 専用のかるた会と選手を DB に作り，会の id を返す（会は画面・API からは作れない） */
async function createOrg() {
  const admin = adminClient();
  const org = await admin.from('organizations').insert({ name: ORG_NAME }).select('id').single();
  if (org.error) throw new Error(`専用のかるた会の作成に失敗: ${org.error.message}`);
  const players = await admin.from('players').insert(
    PLAYERS.map((name) => ({ org_id: org.data.id, name, name_kana: 'べりふぁい', rank: 'C' })),
  );
  if (players.error) throw new Error(`選手の作成に失敗: ${players.error.message}`);
  return org.data.id;
}

// ── 対戦決定の画面に依存する操作（画面の構成が変わったら，ここだけを直す） ──

/** 参加者を選ぶ画面を開く */
const openSelection = (page, orgId) => open(page, orgUrl('/matches', orgId));

/** 参加者を選ぶ */
async function selectPlayers(page, names) {
  for (const name of names) await page.getByRole('button').filter({ hasText: name }).click();
}

/** ちょうど names の選手だけが参加者に選ばれた表示になるのを待つ */
async function waitSelected(page, names) {
  await page
    .getByText(`${names.length} / ${PLAYERS.length} 人選択中`, { exact: true })
    .waitFor({ timeout: TIMEOUT });
  // 選択済みの選手の行の末尾には「-」（外す），未選択の行には「+」（加える）が付く
  for (const name of names) {
    await page
      .getByRole('button')
      .filter({ hasText: name })
      .filter({ has: page.getByText('-', { exact: true }) })
      .waitFor({ timeout: TIMEOUT });
  }
}

/** 参加者を選ぶ画面から，対戦を決める画面へ進む */
async function goToDecide(page) {
  await page.getByRole('button', { name: '対戦決めに進む' }).click();
  await page.waitForURL((url) => url.pathname.endsWith('/matches/decide'), { timeout: TIMEOUT });
  await waitLoaded(page);
}

/** 組み合わせを決める */
const decidePairs = (page) => page.getByRole('button', { name: '対戦を決める' }).click();

/** ペアが count 組になるのを待ち，各ペアの選手名を「A vs B」の形で返す */
async function waitPairs(page, count) {
  await page
    .getByRole('heading', { name: `対戦ペア（${count}組）` })
    .waitFor({ timeout: TIMEOUT });
  const cards = await page.locator('[data-pair-card]').allInnerTexts();
  return cards.map((text) => text.match(/verify-\w/g)?.join(' vs ') ?? text);
}

/** 先頭のペアを解除する */
const removeFirstPair = (page) =>
  page.getByRole('button', { name: 'ペアを解除' }).first().click();

// ── 在席表示（src/components/layout/PresenceBar.tsx） ──

/**
 * 相手（role の検証用ユーザー）の在席表示．専用のかるた会では選手と結びつけていないため，
 * 名前はメールアドレスの @ より前になる（src/lib/supabase/member.ts の resolveMemberNames）
 */
const presenceOf = (page, role) =>
  page
    .getByRole('status')
    .filter({ hasText: `browser-verify-${role}さんもこの画面を開いています` });

/** 互いの在席表示が出るのを待つ */
async function waitBothPresent(master, editor) {
  await Promise.all([
    presenceOf(master, 'editor').waitFor({ timeout: TIMEOUT }),
    presenceOf(editor, 'master').waitFor({ timeout: TIMEOUT }),
  ]);
}

/** page に出ている role の在席表示が，leave（相手が離れる操作）の後に消えることを確かめる */
async function expectPresenceGone(page, role, leave) {
  // 初めから出ていなければ「消えた」ことにならない
  assert(await presenceOf(page, role).isVisible(), `離れる前に ${role} の在席表示が出ていない`);
  await leave();
  await presenceOf(page, role).waitFor({ state: 'hidden', timeout: TIMEOUT });
}

const orgId = await createOrg();

await withBrowser({ role: 'master', orgId }, async (master) => {
  await withBrowser({ role: 'editor', orgId }, async (editor) => {
    await check('同じ画面を開くと，互いの在席表示が出る', editor, async () => {
      await openSelection(master, orgId);
      await openSelection(editor, orgId);
      await waitBothPresent(master, editor);
    });

    await check('master が選んだ参加者が editor の画面に反映される', editor, async () => {
      await selectPlayers(master, MASTER_PICKS);
      await waitSelected(editor, MASTER_PICKS);
    });

    await check('editor が足した参加者が master の画面に反映される', master, async () => {
      await selectPlayers(editor, EDITOR_PICKS);
      await waitSelected(master, PLAYERS);
    });

    await check('master が決めた組み合わせが editor の画面に反映される', editor, async () => {
      await goToDecide(master);
      await goToDecide(editor);
      await waitBothPresent(master, editor);
      await decidePairs(master);
      const shown = await waitPairs(editor, 2);
      const decided = await waitPairs(master, 2);
      assert(
        shown.join() === decided.join(),
        `組み合わせが違う（master: ${decided.join(' / ')}，editor: ${shown.join(' / ')}）`,
      );
    });

    await check('editor が解除したペアが master の画面からも消える', master, async () => {
      const [, remaining] = await waitPairs(editor, 2);
      await removeFirstPair(editor);
      const shown = await waitPairs(master, 1);
      assert(shown.join() === remaining, `残ったペアが違う（${shown.join(' / ')}，期待: ${remaining}）`);
    });

    await check('editor が別の画面へ移ると，master の画面の在席表示が消える', master, async () => {
      await expectPresenceGone(master, 'editor', () => openViaNav(editor, '対戦履歴'));
    });

    await check('editor が画面を閉じると，master の画面の在席表示が消える', master, async () => {
      await openViaNav(master, '対戦履歴');
      await waitBothPresent(master, editor);
      await expectPresenceGone(master, 'editor', () => editor.close());
    });
  });
});

await done();

// スモーク: 共同編集（対戦決定の下書きの共有・在席表示．Issue #320）．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/07-collab.mjs
// master と editor（別々のユーザー）のブラウザを同時に開き，片方の操作がもう片方に反映されることを確かめる．
// 反映を待つ側の画面は操作も再読み込みもしない（取り直しで偶然通らないように）．
// 通知を取りこぼさないよう，互いの在席表示が出てから（= 両方が Realtime に参加してから）操作する．
//
// 下書きは会ごとに 1 行で，TEST_ORG_ID の下書きには前のシナリオの内容が残っている．選手の人数も固定したいため，
// TEST_ORG_ID とは別の専用のかるた会を毎回作って使う．
// 会の名前には実行 ID が入るため，ランナーの後始末で選手・下書きごと消える．
import { adminClient, assert, createVerifyOrg } from '../session.mjs';
import {
  addParticipants,
  createSuite,
  open,
  openViaNav,
  orgUrl,
  TIMEOUT,
  waitParticipants,
} from '../smoke-helpers.mjs';

const { check, withBrowser, done } = createSuite(process.argv[2]);

// 選手名は 8 文字以内（PLAYER_NAME_MAX_LENGTH）
const MASTER_PICKS = ['verify-s', 'verify-t'];
const EDITOR_PICKS = ['verify-u', 'verify-w'];
const PLAYERS = [...MASTER_PICKS, ...EDITOR_PICKS];
// 接続が切れたときのチェック用．前の試合と同じ組を必ず避けられるよう 8 人にする．
// 全員同じ級にすると，同じ履歴からは必ず同じ組が出る（＝履歴が古いままなら必ず重複して，見逃さない）
const OFFLINE_PLAYERS = [...'abcdefgh'].map((c) => `verify-${c}`);

/** 専用のかるた会と選手を DB に作り，会の id を返す */
async function createOrg(label, names) {
  const id = await createVerifyOrg(label);
  const players = await adminClient().from('players').insert(
    names.map((name) => ({ org_id: id, name, name_kana: 'べりふぁい', rank: 'C' })),
  );
  if (players.error) throw new Error(`選手の作成に失敗: ${players.error.message}`);
  return id;
}

// ── 対戦決定の画面に依存する操作（画面の構成が変わったら，ここと smoke-helpers.mjs の参加者の操作を直す） ──

/** 対戦決定の画面を開く */
const openMatches = (page, orgId) => open(page, orgUrl('/matches', orgId));

/** 参加者を選ぶ */
const selectPlayers = addParticipants;

/** ちょうど names の選手だけが参加者になった表示を待つ */
const waitSelected = waitParticipants;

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

/** 確認ダイアログまで進めて保存し，保存の表示が出るのを待つ */
async function savePairs(page) {
  await page.getByRole('button', { name: '確定・保存' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await page
    .getByRole('status')
    .filter({ hasText: '対戦データを保存しました' })
    .waitFor({ timeout: TIMEOUT });
}

/** Realtime の接続を切れるようにする（画面を開く前に呼ぶ）．戻り値を呼ぶと切れ，つなぎ直しもできなくなる */
async function interceptRealtime(context) {
  let blocked = false;
  const connections = [];
  await context.routeWebSocket(/\/realtime\//, (ws) => {
    if (blocked) {
      ws.close();
      return;
    }
    // 転送の処理を付けなければ，双方向ともそのまま流れる
    connections.push({ ws, server: ws.connectToServer() });
  });
  return async () => {
    blocked = true;
    for (const { ws, server } of connections.splice(0)) {
      await server.close().catch(() => {});
      await ws.close({ code: 1012 }).catch(() => {});
    }
  };
}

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

const orgId = await createOrg('共同編集', PLAYERS);

await withBrowser({ role: 'master', orgId }, async (master) => {
  await withBrowser({ role: 'editor', orgId }, async (editor) => {
    await check('同じ画面を開くと，互いの在席表示が出る', editor, async () => {
      await openMatches(master, orgId);
      await openMatches(editor, orgId);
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

// 他の人の保存は通知でしか分からないため，接続が切れている間も「対戦を決める」のときに履歴を取り直す（Issue #354）
const offlineOrgId = await createOrg('接続切れ', OFFLINE_PLAYERS);

await withBrowser({ role: 'master', orgId: offlineOrgId }, async (master, { context }) => {
  const disconnect = await interceptRealtime(context);
  await withBrowser({ role: 'editor', orgId: offlineOrgId }, async (editor) => {
    await check('master の接続が切れている間に editor が保存しても，master が決めた組に同じ組が出ない', master, async () => {
      await openMatches(master, offlineOrgId);
      await openMatches(editor, offlineOrgId);
      await waitBothPresent(master, editor);
      await selectPlayers(editor, OFFLINE_PLAYERS);
      await waitSelected(master, OFFLINE_PLAYERS);

      await disconnect();
      const disconnected = master.getByText('接続が切れています');
      await disconnected.waitFor({ timeout: TIMEOUT });
      await decidePairs(editor);
      const saved = await waitPairs(editor, 4);
      await savePairs(editor);

      // つなぎ直していれば保存の通知が届いてしまい，押したときの取り直しを確かめたことにならない
      assert(await disconnected.isVisible(), 'master が決める前に接続が戻っている');
      await decidePairs(master);
      const decided = await waitPairs(master, 4);
      const key = (pair) => pair.split(' vs ').sort().join(' vs ');
      const savedKeys = saved.map(key);
      const repeated = decided.map(key).filter((pair) => savedKeys.includes(pair));
      assert(
        repeated.length === 0,
        `直前の試合と同じ組が出た: ${repeated.join(' / ')}（保存した組: ${savedKeys.join(' / ')}）`,
      );
    });

    // 試合番号も通知が無ければ進まないため，確認を開いたときに取り直す（Issue #360）
    await check('続けて master が確認を開くと第2試合と出て，第2試合として保存される', master, async () => {
      await master.getByRole('button', { name: '確定・保存' }).click();
      const dialog = master.getByRole('dialog');
      await dialog.getByText(/第2試合/).waitFor({ timeout: TIMEOUT });
      assert(await master.getByText('接続が切れています').isVisible(), '確認を開く前に接続が戻っている');
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      await master
        .getByRole('status')
        .filter({ hasText: /対戦データを保存しました.*第2試合/ })
        .waitFor({ timeout: TIMEOUT });
      const { data, error } = await adminClient().from('matches').select('match_no').eq('org_id', offlineOrgId);
      if (error) throw new Error(`対戦の取得に失敗: ${error.message}`);
      const numbers = data.map((row) => row.match_no).sort().join();
      assert(numbers === '1,1,1,1,2,2,2,2', `保存された試合番号が違う（${numbers}）`);
    });
  });
});

await done();

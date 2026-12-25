// スモーク: 出欠（調整さんの取り込み）の表示と対戦決定への反映（Issue #276）．
//   node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/06-attendance.mjs
// 調整さんの実ページにはアクセスしない．取り込み済みの状態をダミーの出欠表として DB に直接作り，
// 取り込み日時（fetched_at）を未来にして，対戦決定画面を開いたときの自動の取り込み
// （/api/attendance-sheets/day の auto．直前に取り込んだ出欠表は取り直さない）を止める．
// 「最新を取り込む」ボタンは押さない（押すと調整さんへ取りに行きうる）．
// 選手・回答者の名前は verify- のダミーだけを使う（実在の個人名を画面・スクリーンショットに出さない）．
// 作った出欠表・選手はランナーの後始末で会ごと消える．
import { randomBytes } from 'node:crypto';

import { BASE_URL, TEST_ORG_ID, adminClient, assert } from '../session.mjs';
import {
  apiHeaders,
  createSuite,
  open,
  openViaNav,
  orgUrl,
  TIMEOUT,
  waitLoaded,
  waitParticipants,
} from '../smoke-helpers.mjs';

const { check, withBrowser, done } = createSuite(process.argv[2]);

const SHEET_TITLE = 'verify-出欠表';
const KANA = 'べりふぁい';
// 選手名は 8 文字以内（PLAYER_NAME_MAX_LENGTH）．他のスモークの verify- の選手と名前を分ける
const PLAYER_A = 'verify-a'; // 時間帯 1 で ○（参加者に選ばれる）
const PLAYER_B = 'verify-b'; // 時間帯 1 で △（印だけ）
const PLAYER_C = 'verify-c'; // 時間帯 1 で ×
const AMBIGUOUS = 'verify-d'; // 同じ名前の選手を 2 人作る（どちらか決められない警告）
const UNMATCHED = 'verify-n'; // 選手がいない（一致する選手がいない警告 →「選手として登録」）

// 時間帯は他の出欠表と重なりにくい値にする（同じ日の出欠表があっても選び分けられるように）
const SLOT_1 = '23:10-23:30';
const SLOT_2 = '23:30-23:50';

// 回答の値（src/constants/attendance.ts の ATTENDANCE_ANSWER と同じ）
const [NONE, YES, MAYBE, NO] = [0, 1, 2, 3];
const MARKS = { [NONE]: '－', [YES]: '○', [MAYBE]: '△', [NO]: '×' };

// 回答者（調整さんでの並び順）と候補ごとの回答 [時間帯 1, 時間帯 2]
const RESPONDENTS = [
  { name: PLAYER_A, answers: [YES, NO] },
  { name: PLAYER_B, answers: [MAYBE, YES] },
  { name: PLAYER_C, answers: [NO, YES] },
  { name: AMBIGUOUS, answers: [YES, NONE] },
  { name: UNMATCHED, answers: [YES, NO] },
];

// 今日の日付はアプリと同じくローカル時刻で求める（toISOString は UTC の日付になる．Issue #196）
const now = new Date();
const today = [
  now.getFullYear(),
  String(now.getMonth() + 1).padStart(2, '0'),
  String(now.getDate()).padStart(2, '0'),
].join('-');
// 調整さんの候補の書き方（例: 「12/2(水) 18:00-19:30」）
const dayLabel = `${now.getMonth() + 1}/${now.getDate()}(${'日月火水木金土'[now.getDay()]})`;
const CHOICES = [SLOT_1, SLOT_2].map((time, position) => ({
  position,
  label: `${dayLabel} ${time}`,
  date: today,
  time_label: time,
}));

/**
 * 照合用の名前（attendance_responses.name_key）．src/utils/attendance-name.ts の normalizeAttendanceName と同じ規則の
 * うち，ここで使う英数字とハイフンの名前に効くもの（NFKC・区切り文字の除去・小文字化）だけを写している．
 * 選手登録の直後の照合し直しはこの値で回答を引くため，アプリと同じ値にしておく
 */
const nameKey = (name) => name.normalize('NFKC').replace(/[\s・･.,，、_\-‐－―]/g, '').toLowerCase();

const unwrap = async (query, label) => {
  const { data, error } = await query;
  if (error) throw new Error(`${label}に失敗: ${error.message}`);
  return data;
};

/** 選手を API で作り，id を返す（画面からの登録は 03-players.mjs で確認済み） */
async function createPlayer(page, name) {
  const res = await page.request.post(`${BASE_URL}/api/players`, {
    headers: apiHeaders(),
    data: { name, nameKana: KANA, rank: 'C', isGuest: false },
  });
  assert(res.ok(), `事前データ（選手 ${name}）の作成に失敗: ${res.status()}`);
  return (await res.json()).id;
}

/**
 * 調整さんから取り込み済みの状態の出欠表を DB に作り，その id を返す．
 * 一致した回答者には取り込み時と同じく player_id を入れ，同名の選手が複数いる・選手がいない回答者は空にする．
 */
async function createSheet(playerIdByName) {
  const admin = adminClient();
  const sheet = await unwrap(
    admin
      .from('attendance_sheets')
      .insert({
        org_id: TEST_ORG_ID,
        source: 'chouseisan',
        // 調整さんのハッシュの形（16 進 32 桁）の乱数．取りに行かないので実在しない値でよい
        source_hash: randomBytes(16).toString('hex'),
        title: SHEET_TITLE,
        // 取り込み日時を未来にして，自動の取り込み（直前に取り込んだ出欠表は取り直さない）を止める
        fetched_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      })
      .select('id')
      .single(),
    'ダミーの出欠表の作成',
  );
  await unwrap(
    admin.from('attendance_choices').insert(CHOICES.map((c) => ({ ...c, org_id: TEST_ORG_ID, sheet_id: sheet.id }))),
    'ダミーの出欠表の候補の作成',
  );
  await unwrap(
    admin.from('attendance_responses').insert(
      RESPONDENTS.map((r, position) => ({
        org_id: TEST_ORG_ID,
        sheet_id: sheet.id,
        source_member_id: `verify-${position}`,
        position,
        name: r.name,
        name_key: nameKey(r.name),
        answers: r.answers,
        player_id: playerIdByName[r.name] ?? null,
      })),
    ),
    'ダミーの出欠表の回答の作成',
  );
  return sheet.id;
}

/** 「一覧から選ぶ」のパネル（ParticipantListDialog.tsx）を開いて fn を実行し，閉じる */
async function withParticipantList(page, fn) {
  await page.getByRole('button', { name: '一覧から選ぶ' }).click();
  const list = page.getByRole('dialog', { name: '参加者を一覧から選ぶ' });
  await list.waitFor({ timeout: TIMEOUT });
  await fn(list);
  await list.getByRole('button', { name: '閉じる' }).click();
  await list.waitFor({ state: 'hidden', timeout: TIMEOUT });
}

/** 一覧の選手のボタン（名前で引く．参加中は aria-pressed が true） */
const listButton = (page, list, name, pressed) =>
  list.getByRole('button', { pressed }).filter({ has: page.getByText(name, { exact: true }) });

/** 決めかけのペアが消える前の確認（PairLossConfirmDialog.tsx） */
const pairLossDialog = (page) => page.getByRole('dialog').filter({ hasText: '参加者を変更' });

/** 時間帯の選択肢（「<時間帯>（○ N 人）」．同じ日の出欠表が複数あると先頭に出欠表の名前が付く）を選ぶ */
async function selectSlot(page, time) {
  const select = page.getByLabel('出欠（調整さん）の時間帯');
  await select.waitFor({ timeout: TIMEOUT });
  let options = select.locator('option').filter({ hasText: time });
  if ((await options.count()) > 1) options = options.filter({ hasText: SHEET_TITLE });
  const value = await options.first().getAttribute('value');
  await select.selectOption(value);
}

let sheetId = null;

await withBrowser({ role: 'master' }, async (page) => {
  await check('ダミーの出欠表（調整さんへ取りに行かない）と選手を用意できる', null, async () => {
    const playerIdByName = {};
    for (const name of [PLAYER_A, PLAYER_B, PLAYER_C]) playerIdByName[name] = await createPlayer(page, name);
    // 同じ名前の選手を 2 人（照合でどちらか決められない）
    await createPlayer(page, AMBIGUOUS);
    await createPlayer(page, AMBIGUOUS);
    sheetId = await createSheet(playerIdByName);
  });

  await check('出欠表の一覧にダミーの出欠表が表示される', page, async () => {
    assert(sheetId, '出欠表を用意できていない');
    // URL 直打ちの初回表示は取得が 401 になることがあるため（Issue #96），ヘッダーのナビから開く
    await open(page, orgUrl('/players'));
    await openViaNav(page, '出欠', { path: '/attendance' });
    await page.getByRole('heading', { name: '出欠', exact: true }).waitFor({ timeout: TIMEOUT });
    await page.getByRole('link', { name: SHEET_TITLE }).waitFor({ timeout: TIMEOUT });
    const item = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: SHEET_TITLE }) });
    const text = await item.innerText();
    const summary = `候補 ${CHOICES.length} 件・回答 ${RESPONDENTS.length} 人`;
    assert(text.includes(summary), `一覧の概要が想定外（期待: ${summary}）: ${text}`);
  });

  await check('出欠表の詳細に ○△× の表と警告 2 種類（一致する選手がいない・同じ名前の選手が複数）が出る', page, async () => {
    await page.getByRole('link', { name: SHEET_TITLE }).click();
    await page.waitForURL((url) => url.pathname.endsWith(`/attendance/${sheetId}`), { timeout: TIMEOUT });
    await page.getByRole('heading', { name: SHEET_TITLE }).waitFor({ timeout: TIMEOUT });
    await waitLoaded(page, { path: null });

    // 見出し行: 候補・○・△ の集計列のあとに回答者が並び順で並ぶ（AttendanceSheetView.tsx）
    const headers = await page.getByRole('columnheader').allInnerTexts();
    const expectedHeaders = ['候補', '○', '△', ...RESPONDENTS.map((r) => r.name)];
    assert(
      JSON.stringify(headers.map((h) => h.trim())) === JSON.stringify(expectedHeaders),
      `見出し行が想定外: ${headers.join(' / ')}`,
    );
    // 候補ごとの行: ○ の人数・△ の人数・回答者ごとの印
    for (const choice of CHOICES) {
      const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: choice.label }) });
      const cells = (await row.locator('td').allInnerTexts()).map((t) => t.trim());
      const answers = RESPONDENTS.map((r) => r.answers[choice.position]);
      const expected = [
        String(answers.filter((a) => a === YES).length),
        String(answers.filter((a) => a === MAYBE).length),
        ...answers.map((a) => MARKS[a]),
      ];
      assert(
        JSON.stringify(cells) === JSON.stringify(expected),
        `${choice.label} の行が想定外: ${cells.join(' ')}（期待: ${expected.join(' ')}）`,
      );
    }

    const unmatched = page.getByRole('status').filter({ hasText: '一致する選手がいない名前があります' });
    await unmatched.waitFor({ timeout: TIMEOUT });
    const unmatchedText = await unmatched.innerText();
    assert(unmatchedText.includes(`一致する選手がいない名前があります: ${UNMATCHED}`), `警告の名前が想定外: ${unmatchedText}`);
    await unmatched.getByRole('link', { name: `${UNMATCHED} を選手として登録` }).waitFor({ timeout: TIMEOUT });

    const ambiguous = page.getByRole('status').filter({ hasText: '同じ名前の選手が複数います' });
    await ambiguous.waitFor({ timeout: TIMEOUT });
    const ambiguousText = await ambiguous.innerText();
    assert(ambiguousText.includes(`同じ名前の選手が複数います: ${AMBIGUOUS}`), `警告の名前が想定外: ${ambiguousText}`);
  });

  await check('対戦決定で時間帯を選ぶと ○ の選手だけが参加者に選ばれ，△ の選手は印だけ付く', page, async () => {
    await openViaNav(page, '対戦決定');
    // TEST_ORG_ID の下書きに決めかけのペアが残っていると，時間帯を選んだときに確認が出る
    // （○ の選手はここで作ったばかりなので，残っているペアは必ず消える）
    const hadPairs = (await page.locator('[data-pair-card]').count()) > 0;
    await selectSlot(page, SLOT_1);
    if (hadPairs) await pairLossDialog(page).getByRole('button', { name: '変更する' }).click();

    // 時間帯 1 で選手に当たった ○ は verify-a だけ（verify-d は同名の選手が複数・verify-n は選手がいないため当たらない）
    await waitParticipants(page, [PLAYER_A]);

    // ○・△ の印は参加者の一覧に出る
    await withParticipantList(page, async (list) => {
      await list.getByText(/^1 \/ \d+ 人選択中$/).waitFor({ timeout: TIMEOUT });
      const joinedA = listButton(page, list, PLAYER_A, true);
      await joinedA.waitFor({ timeout: TIMEOUT });
      assert((await joinedA.getByTitle('出欠: ○').count()) === 1, `${PLAYER_A} に ○ の印が無い`);
      const notJoinedB = listButton(page, list, PLAYER_B, false);
      await notJoinedB.waitFor({ timeout: TIMEOUT });
      assert((await notJoinedB.getByTitle('出欠: △').count()) === 1, `${PLAYER_B} に △ の印が無い`);
      // × の選手は未参加のまま印も付かない
      const notJoinedC = listButton(page, list, PLAYER_C, false);
      await notJoinedC.waitFor({ timeout: TIMEOUT });
      assert((await notJoinedC.getByTitle(/^出欠:/).count()) === 0, `${PLAYER_C}（×）に印が付いている`);
      // 同名の選手（どちらか決められない）は ○ でも 2 人とも参加者に選ばれない
      const ambiguous = await listButton(page, list, AMBIGUOUS, false).count();
      assert(ambiguous === 2, `未参加の同名の ${AMBIGUOUS} が ${ambiguous} 人（期待: 2 人）`);
    });

    // 対戦決定画面にも 2 種類の警告が出る（AttendanceSlotSelector.tsx）
    await page.getByText(/一致する選手がいない名前:/).waitFor({ timeout: TIMEOUT });
    await page.getByText(`同じ名前の選手が複数います: ${AMBIGUOUS}`).waitFor({ timeout: TIMEOUT });
  });

  await check('「選手として登録」から登録して戻ると，その選手が出欠に当たり参加者に加わる', page, async () => {
    await page.getByRole('link', { name: UNMATCHED, exact: true }).click();
    await page.waitForURL((url) => url.pathname.endsWith('/players/new'), { timeout: TIMEOUT });
    // 名前は URL に入れない（アクセスログや履歴に残るため．Issue #402）
    assert(!decodeURIComponent(page.url()).includes(UNMATCHED), `URL に名前が入っている: ${page.url()}`);
    // 名前の欄には調整さんの名前が最初から入っている
    const nameInput = page.getByLabel('名前', { exact: true });
    await nameInput.waitFor({ timeout: TIMEOUT });
    assert((await nameInput.inputValue()) === UNMATCHED, `名前の欄が想定外: ${await nameInput.inputValue()}`);
    await page.getByLabel('よみ（ひらがな）').fill(KANA);
    const submit = page.getByRole('button', { name: '登録', exact: true });
    await page.waitForFunction(
      () => !document.querySelector('form button[type="submit"]').disabled,
      null,
      { timeout: TIMEOUT },
    );
    await submit.click();

    // 登録後は対戦決定画面に戻り，選んでいた時間帯のまま，新しく当たった ○ の選手が参加者に加わる
    await page.waitForURL((url) => url.pathname.endsWith('/matches'), { timeout: TIMEOUT });
    // 戻った直後は下書きに残っている参加者（verify-a）が先に出て，新しく当たった選手はその後に加わる．
    // 人数と全員分の名前を待つので，加わる前の状態では通らない（手で選んでいない人が加わっても通らない）
    await waitParticipants(page, [PLAYER_A, UNMATCHED]);
    await withParticipantList(page, async (list) => {
      const joinedN = listButton(page, list, UNMATCHED, true);
      await joinedN.waitFor({ timeout: TIMEOUT });
      assert((await joinedN.getByTitle('出欠: ○').count()) === 1, `${UNMATCHED} に ○ の印が無い`);
    });
    // 一致する選手がいない名前は無くなる（同名の警告は残る）
    await page.getByText(`同じ名前の選手が複数います: ${AMBIGUOUS}`).waitFor({ timeout: TIMEOUT });
    assert((await page.getByText(/一致する選手がいない名前:/).count()) === 0, '一致する選手がいない名前の警告が残っている');
  });

  await check('決めかけのペアが消える時間帯を選ぶと確認が出て，キャンセルなら何も変わらず，続けると参加者が替わる', page, async () => {
    const pairs = page.locator('[data-pair-card]');
    const slot = page.getByLabel('出欠（調整さん）の時間帯');
    await page.getByRole('button', { name: '対戦を決める' }).click();
    await page.getByRole('heading', { name: '対戦ペア（1組）' }).waitFor({ timeout: TIMEOUT });
    const before = await slot.inputValue();

    // 時間帯 2 の ○ は verify-b・verify-c で，組んだ 2 人はどちらも外れる
    const dialog = pairLossDialog(page);
    await selectSlot(page, SLOT_2);
    await dialog.getByText('1 組', { exact: true }).waitFor({ timeout: TIMEOUT });
    await dialog.getByRole('button', { name: 'キャンセル' }).click();
    await dialog.waitFor({ state: 'hidden', timeout: TIMEOUT });
    assert((await slot.inputValue()) === before, 'キャンセルしたのに時間帯が替わっている');
    assert((await pairs.count()) === 1, 'キャンセルしたのにペアが消えている');

    await selectSlot(page, SLOT_2);
    await dialog.getByRole('button', { name: '変更する' }).click();
    await waitParticipants(page, [PLAYER_B, PLAYER_C]);
    assert((await pairs.count()) === 0, '参加者が替わったのにペアが残っている');
  });

  await check('登録した選手は出欠表の詳細でも当たっている（一致する選手がいない警告が消える）', page, async () => {
    await openViaNav(page, '出欠', { path: '/attendance' });
    await page.getByRole('link', { name: SHEET_TITLE }).click();
    await page.waitForURL((url) => url.pathname.endsWith(`/attendance/${sheetId}`), { timeout: TIMEOUT });
    await page.getByRole('heading', { name: SHEET_TITLE }).waitFor({ timeout: TIMEOUT });
    // 取得の完了は同名の警告（消えずに残る）で確かめてから，消えた方の警告を数える
    await page.getByRole('status').filter({ hasText: '同じ名前の選手が複数います' }).waitFor({ timeout: TIMEOUT });
    const unmatched = await page.getByRole('status').filter({ hasText: '一致する選手がいない名前があります' }).count();
    assert(unmatched === 0, '登録した選手が出欠表の詳細で当たっていない（一致する選手がいない警告が残っている）');
  });
});

await done();

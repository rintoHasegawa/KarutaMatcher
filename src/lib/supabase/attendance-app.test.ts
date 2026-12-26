// @vitest-environment node
/**
 * アプリの出欠表の保存・回答用 URL の引き当て（src/lib/supabase/attendance-app.ts）のテスト．
 * 仕様: SPEC_01「attendance_choices」（アプリの候補の label は「12/2(水) 18:00-19:30」の形．
 * 表示の順は日付 → 時間帯 → 足した順），「attendance_answer_links」（token_hash で引く），
 * 「アプリの出欠表」（名前と選手の対応は調整さんの取り込みと同じ完全一致の照合），
 * SPEC_02「出欠の回答用 URL（ログインしない回答）」（アプリの出欠表であることを確かめる．
 * 返す情報はかるた会名・出欠表の名前・候補・全員の回答・選手の名前だけ．回答者は 300 人まで）
 */
import { createHash } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import { ATTENDANCE_MAX_RESPONDENTS } from '@/constants/attendance';
import { createMockRpcClient, type MockRpcClient, type QueryResult } from '@/test-utils/supabase-mock';

import {
  findAnswerLinkTarget,
  loadPublicAttendanceSheet,
  saveAppAttendanceChoices,
  saveAttendanceAnswer,
} from './attendance-app';

const ORG = 'org-A';
const SHEET = '00000000-0000-4000-8000-0000000000a1';
const TOKEN = 'A'.repeat(43);
const C1 = '00000000-0000-4000-8000-0000000000c1';
const C2 = '00000000-0000-4000-8000-0000000000c2';

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function makeAdmin(tables: Record<string, QueryResult[]> = {}, rpcResult: QueryResult = {}): MockRpcClient {
  return createMockRpcClient({ tables }, rpcResult);
}

// テストでは Supabase の型付きクライアントの代わりにモックを渡す
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asClient = (m: MockRpcClient) => m as any;

describe('saveAppAttendanceChoices', () => {
  test('候補を日付 → 時間帯の順に並べ，日付と時間帯から作った表示名を付けて DB 関数に渡す', async () => {
    const admin = makeAdmin();

    const error = await saveAppAttendanceChoices(asClient(admin), ORG, SHEET, '2026年12月の練習', [
      { id: null, date: '2026-12-09', timeLabel: null },
      { id: C1, date: '2026-12-02', timeLabel: '19:30-21:00' },
      { id: null, date: '2026-12-02', timeLabel: '18:00-19:30' },
    ]);

    expect(error).toBeNull();
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = admin.rpc.mock.calls[0];
    expect(fn).toBe('save_app_attendance_choices');
    expect(args).toMatchObject({ p_org_id: ORG, p_sheet_id: SHEET, p_title: '2026年12月の練習' });
    expect(args.p_choices).toEqual([
      { id: null, label: '12/2(水) 18:00-19:30', date: '2026-12-02', time_label: '18:00-19:30' },
      { id: C1, label: '12/2(水) 19:30-21:00', date: '2026-12-02', time_label: '19:30-21:00' },
      { id: null, label: '12/9(水)', date: '2026-12-09', time_label: null },
    ]);
  });

  test('編集を始めたときの内容を渡すと，DB 関数の形（time_label）で p_expected に渡す（Issue #415）', async () => {
    const admin = makeAdmin();

    await saveAppAttendanceChoices(
      asClient(admin),
      ORG,
      SHEET,
      '新しい名前',
      [{ id: C1, date: '2026-12-03', timeLabel: null }],
      {
        title: '元の名前',
        choices: [
          { id: C1, date: '2026-12-02', timeLabel: '18:00-19:30' },
          { id: C2, date: '2026-12-09', timeLabel: null },
        ],
      },
    );

    const [, args] = admin.rpc.mock.calls[0];
    expect(args.p_title).toBe('新しい名前');
    expect(args.p_expected).toEqual({
      title: '元の名前',
      choices: [
        { id: C1, date: '2026-12-02', time_label: '18:00-19:30' },
        { id: C2, date: '2026-12-09', time_label: null },
      ],
    });
  });

  test('編集を始めたときの内容を省略すると，比べない（p_expected に値を渡さない）', async () => {
    const admin = makeAdmin();

    await saveAppAttendanceChoices(asClient(admin), ORG, SHEET, 't', [{ id: null, date: '2026-12-02', timeLabel: null }]);

    expect(admin.rpc.mock.calls[0][1].p_expected ?? null).toBeNull();
  });

  test('DB 関数のエラーをそのまま返す', async () => {
    const admin = makeAdmin({}, { error: { message: 'attendance_sheet_not_app' } });

    const error = await saveAppAttendanceChoices(asClient(admin), ORG, SHEET, 't', [
      { id: null, date: '2026-12-02', timeLabel: null },
    ]);

    expect(error).toEqual({ message: 'attendance_sheet_not_app' });
  });
});

describe('saveAttendanceAnswer', () => {
  const PLAYERS = [
    { id: 'p-yamada', name: '山田太郎', name_kana: 'やまだたろう' },
    { id: 'p-s1', name: '鈴木花子', name_kana: 'すずきはなこ' },
    { id: 'p-s2', name: '鈴木花子', name_kana: 'すずきはなこ' },
  ];

  test('名前を今の選手と照合して player_id を決め，回答者の上限とともに DB 関数に渡す', async () => {
    const admin = makeAdmin({ players: [{ data: PLAYERS }] }, { data: 'resp-1' });

    const result = await saveAttendanceAnswer(asClient(admin), ORG, SHEET, null, {
      name: '山田 太郎',
      comment: '遅れます',
      answers: { [C1]: 1, [C2]: 3 },
    });

    expect(result).toEqual({ id: 'resp-1', error: null });
    // 照合の相手は対象かるた会の削除されていない選手
    expect(admin.calls.players.eq).toContainEqual(['org_id', ORG]);
    expect(admin.calls.players.is).toContainEqual(['deleted_at', null]);
    const [fn, args] = admin.rpc.mock.calls[0];
    expect(fn).toBe('save_attendance_response');
    expect(args).toMatchObject({
      p_org_id: ORG,
      p_sheet_id: SHEET,
      p_response_id: null,
      p_name: '山田 太郎',
      p_comment: '遅れます',
      p_answers: { [C1]: 1, [C2]: 3 },
      p_player_id: 'p-yamada',
      p_max_respondents: ATTENDANCE_MAX_RESPONDENTS,
    });
    expect(ATTENDANCE_MAX_RESPONDENTS).toBe(300);
    expect(typeof args.p_name_key).toBe('string');
    expect(args.p_name_key).not.toBe('');
  });

  test('読みでも当たる（完全一致）', async () => {
    const admin = makeAdmin({ players: [{ data: PLAYERS }] });

    await saveAttendanceAnswer(asClient(admin), ORG, SHEET, null, { name: 'ヤマダタロウ', comment: null, answers: {} });

    expect(admin.rpc.mock.calls[0][1].p_player_id).toBe('p-yamada');
  });

  test.each([
    ['同じ名前の選手が複数いる', '鈴木花子'],
    ['部分一致しかしない', '山田'],
    ['選手にいない', '見学者'],
  ])('%s名前は選手に当てない（player_id は null）', async (_label, name) => {
    const admin = makeAdmin({ players: [{ data: PLAYERS }] });

    await saveAttendanceAnswer(asClient(admin), ORG, SHEET, null, { name, comment: null, answers: {} });

    expect(admin.rpc.mock.calls[0][1].p_player_id).toBeNull();
  });

  test('回答 ID を渡すとその回答の書き換えとして DB 関数に渡す', async () => {
    const RESP = '00000000-0000-4000-8000-0000000000e1';
    const admin = makeAdmin({ players: [{ data: [] }] }, { data: RESP });

    const result = await saveAttendanceAnswer(asClient(admin), ORG, SHEET, RESP, { name: 'x', comment: null, answers: {} });

    expect(admin.rpc.mock.calls[0][1].p_response_id).toBe(RESP);
    expect(result.id).toBe(RESP);
  });

  test('表記ゆれ（空白・ひらがな／カタカナ・全角半角）だけが違う名前は，同じ照合キーで DB 関数に渡す', async () => {
    const keyOf = async (name: string) => {
      const admin = makeAdmin({ players: [{ data: [] }] });
      await saveAttendanceAnswer(asClient(admin), ORG, SHEET, null, { name, comment: null, answers: {} });
      return admin.rpc.mock.calls[0][1].p_name_key as string;
    };

    const key = await keyOf('やまだたろう');

    expect(await keyOf('やまだ　たろう')).toBe(key);
    expect(await keyOf('ヤマダ タロウ')).toBe(key);
    expect(await keyOf('ﾔﾏﾀﾞﾀﾛｳ')).toBe(key);
    expect(await keyOf('やまだじろう')).not.toBe(key);
  });

  test('選手を読めなければ保存しない', async () => {
    const admin = makeAdmin({ players: [{ data: null, error: { message: 'fail' } }] });

    const result = await saveAttendanceAnswer(asClient(admin), ORG, SHEET, null, { name: 'x', comment: null, answers: {} });

    expect(result.id).toBeNull();
    expect(result.error).toEqual({ message: 'fail' });
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('DB 関数のエラーを返す', async () => {
    const admin = makeAdmin({ players: [{ data: [] }] }, { error: { message: 'attendance_name_taken' } });

    const result = await saveAttendanceAnswer(asClient(admin), ORG, SHEET, null, { name: 'x', comment: null, answers: {} });

    expect(result).toEqual({ id: null, error: { message: 'attendance_name_taken' } });
  });
});

describe('findAnswerLinkTarget', () => {
  test('トークンの SHA-256 で引き（生のトークンでは引かない），アプリの出欠表なら出欠表を返す', async () => {
    const admin = makeAdmin({
      attendance_answer_links: [{ data: { sheet_id: SHEET, org_id: ORG } }],
      attendance_sheets: [{ data: { id: SHEET } }],
    });

    const result = await findAnswerLinkTarget(asClient(admin), TOKEN);

    expect(result).toEqual({ target: { orgId: ORG, sheetId: SHEET }, error: null });
    const linkEq = admin.calls.attendance_answer_links.eq;
    expect(linkEq).toContainEqual(['token_hash', sha256(TOKEN)]);
    expect(linkEq.some(([col]) => col === 'token')).toBe(false);
    // 出欠表は id・かるた会・取り込み元（app）で確かめる
    expect(admin.calls.attendance_sheets.eq).toContainEqual(['id', SHEET]);
    expect(admin.calls.attendance_sheets.eq).toContainEqual(['org_id', ORG]);
    expect(admin.calls.attendance_sheets.eq).toContainEqual(['source', 'app']);
  });

  test('知らないトークン（作り直した後の古いトークンを含む）は null', async () => {
    const admin = makeAdmin({ attendance_answer_links: [{ data: null }] });

    const result = await findAnswerLinkTarget(asClient(admin), TOKEN);

    expect(result).toEqual({ target: null, error: null });
    expect(admin.calls.attendance_sheets).toBeUndefined();
  });

  test('アプリの出欠表でない（調整さんの出欠表を指す）トークンは null', async () => {
    const admin = makeAdmin({
      attendance_answer_links: [{ data: { sheet_id: SHEET, org_id: ORG } }],
      attendance_sheets: [{ data: null }],
    });

    const result = await findAnswerLinkTarget(asClient(admin), TOKEN);

    expect(result).toEqual({ target: null, error: null });
  });

  test.each([
    ['回答用 URL', { attendance_answer_links: [{ data: null, error: { message: 'e1' } }] }],
    [
      '出欠表',
      {
        attendance_answer_links: [{ data: { sheet_id: SHEET, org_id: ORG } }],
        attendance_sheets: [{ data: null, error: { message: 'e1' } }],
      },
    ],
  ])('%sを読めなければエラーを返す', async (_label, tables) => {
    const admin = makeAdmin(tables as Record<string, QueryResult[]>);

    const result = await findAnswerLinkTarget(asClient(admin), TOKEN);

    expect(result).toEqual({ target: null, error: { message: 'e1' } });
  });
});

describe('loadPublicAttendanceSheet', () => {
  function publicTables(overrides: Record<string, QueryResult[]> = {}): Record<string, QueryResult[]> {
    return {
      organizations: [{ data: { name: '〇〇かるた会' } }],
      attendance_sheets: [{ data: { title: '2026年12月の練習' } }],
      attendance_choices: [
        {
          data: [
            // position は足した順．表示は日付 → 時間帯の順
            { id: 'c-late', position: 0, label: '12/9(水)', date: '2026-12-09', time_label: null },
            { id: 'c-b', position: 1, label: '12/2(水) 19:30-21:00', date: '2026-12-02', time_label: '19:30-21:00' },
            { id: 'c-a', position: 2, label: '12/2(水) 18:00-19:30', date: '2026-12-02', time_label: '18:00-19:30' },
          ],
        },
      ],
      attendance_responses: [
        {
          data: [
            { id: 'r1', name: '山田太郎', comment: null, answers: [1, 2, 3], player_id: 'p-yamada', name_key: 'やまだたろう' },
          ],
        },
      ],
      players: [
        {
          data: [
            { id: 'p-s1', name: '鈴木花子', name_kana: 'すずきはなこ', grade: 'A' },
            { id: 'p-s2', name: '鈴木花子', name_kana: 'すずきはなこ', grade: 'B' },
            { id: 'p-yamada', name: '山田太郎', name_kana: 'やまだたろう', grade: 'C' },
          ],
        },
      ],
      ...overrides,
    };
  }

  test('かるた会名・出欠表の名前・候補（表示の順）・全員の回答・選手の名前だけを返す', async () => {
    const admin = makeAdmin(publicTables());

    const { sheet, error } = await loadPublicAttendanceSheet(asClient(admin), { orgId: ORG, sheetId: SHEET });

    expect(error).toBeNull();
    expect(sheet).toEqual({
      orgName: '〇〇かるた会',
      title: '2026年12月の練習',
      choices: [
        { id: 'c-a', position: 2, label: '12/2(水) 18:00-19:30' },
        { id: 'c-b', position: 1, label: '12/2(水) 19:30-21:00' },
        { id: 'c-late', position: 0, label: '12/9(水)' },
      ],
      responses: [{ id: 'r1', name: '山田太郎', comment: null, answers: [1, 2, 3] }],
      // 同じ名前の選手は 1 つにまとめ，読み・区分・選手 ID は返さない
      playerNames: ['鈴木花子', '山田太郎'],
    });
    expect(Object.keys(sheet!).sort()).toEqual(['choices', 'orgName', 'playerNames', 'responses', 'title']);
  });

  test('対象かるた会・出欠表で絞り込み，削除された選手は名前に出さない', async () => {
    const admin = makeAdmin(publicTables());

    await loadPublicAttendanceSheet(asClient(admin), { orgId: ORG, sheetId: SHEET });

    expect(admin.calls.organizations.eq).toContainEqual(['id', ORG]);
    expect(admin.calls.attendance_sheets.eq).toContainEqual(['id', SHEET]);
    expect(admin.calls.attendance_sheets.eq).toContainEqual(['org_id', ORG]);
    for (const table of ['attendance_choices', 'attendance_responses']) {
      expect(admin.calls[table].eq).toContainEqual(['org_id', ORG]);
      expect(admin.calls[table].eq).toContainEqual(['sheet_id', SHEET]);
    }
    expect(admin.calls.players.eq).toContainEqual(['org_id', ORG]);
    expect(admin.calls.players.is).toContainEqual(['deleted_at', null]);
  });

  test.each([
    ['かるた会', { organizations: [{ data: null }] }],
    ['出欠表', { attendance_sheets: [{ data: null }] }],
  ])('%sが見つからなければ null', async (_label, overrides) => {
    const admin = makeAdmin(publicTables(overrides));

    const { sheet, error } = await loadPublicAttendanceSheet(asClient(admin), { orgId: ORG, sheetId: SHEET });

    expect(sheet).toBeNull();
    expect(error).toBeNull();
  });

  test('読み込みに失敗したらエラーを返す', async () => {
    const admin = makeAdmin(publicTables({ attendance_responses: [{ data: null, error: { message: 'fail' } }] }));

    const { sheet, error } = await loadPublicAttendanceSheet(asClient(admin), { orgId: ORG, sheetId: SHEET });

    expect(sheet).toBeNull();
    expect(error).toEqual({ message: 'fail' });
  });
});

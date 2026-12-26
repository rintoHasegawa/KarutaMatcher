// @vitest-environment node
/**
 * 出欠の回答用 URL の API（GET / POST /api/attendance-answer/[token]．ログイン不要）のテスト．
 * 仕様: SPEC_01「出欠」の API 表，SPEC_02「認証不要な公開エンドポイント」と
 * 「出欠の回答用 URL（ログインしない回答）」（形の違うトークンは DB に問い合わせずに 404．
 * 未発行・作り直し前・アプリの出欠表でないトークンも 404．token_hash で引く．
 * 返す情報はかるた会名・出欠表の名前・候補・全員の回答・選手の名前だけ．Cache-Control: no-store．
 * 名前は必須・100 文字以内，コメントは 1000 文字以内，回答は { <候補 ID>: 0〜3 } で 200 件まで．
 * 候補が変わっていたら 409．回答の操作者は無し（「システム」））
 * 回答の指定（Issue #415）: responseId を付けるとその回答を書き換える（UUID の形でなければ 400，その出欠表に無ければ 404，
 * 変えた名前の回答がほかにあれば 409）．付けなければ同じ名前の回答を上書きする
 */
import { createHash } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { makeRequest } from '@/test-utils/request';
import { createMockSupabaseClient, type MockSupabaseClient, type QueryResult } from '@/test-utils/supabase-mock';

const mockAdminClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => mockAdminClient.current),
}));

import { createAdminClient } from '@/lib/supabase/admin';
import { GET, POST } from './route';

const TOKEN = 'abcDEF123_-abcDEF123_-abcDEF123_-abcDEF1234';
const ORG = 'org-A';
const SHEET = '00000000-0000-4000-8000-0000000000a1';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const C2 = '00000000-0000-4000-8000-0000000000c2';

type AdminMock = MockSupabaseClient & { rpc: ReturnType<typeof vi.fn> };

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** トークンが指す出欠表を引ける状態（アプリの出欠表） */
const LINK_FOUND: Record<string, QueryResult[]> = {
  attendance_answer_links: [{ data: { sheet_id: SHEET, org_id: ORG } }],
  attendance_sheets: [{ data: { id: SHEET } }, { data: { title: '2026年12月の練習' } }],
};

function setAdmin(
  tables: Record<string, QueryResult[]> = LINK_FOUND,
  rpcResult: { data?: unknown; error?: { message: string } | null } = {},
): AdminMock {
  const admin = createMockSupabaseClient({ tables }) as AdminMock;
  admin.rpc = vi.fn().mockResolvedValue({ data: rpcResult.data ?? null, error: rpcResult.error ?? null });
  mockAdminClient.current = admin;
  return admin;
}

function makeParams(token = TOKEN) {
  return { params: Promise.resolve({ token }) };
}

function getRequest(token = TOKEN): NextRequest {
  return makeRequest(`http://localhost/api/attendance-answer/${token}`);
}

function postRequest(body: unknown, token = TOKEN, raw = false): NextRequest {
  return makeRequest(`http://localhost/api/attendance-answer/${token}`, {
    method: 'POST',
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

const VALID_ANSWER = { name: '山田太郎', comment: '遅れます', answers: { [C1]: 1, [C2]: 3 } };

beforeEach(() => {
  vi.clearAllMocks();
  mockAdminClient.current = null;
});

afterEach(() => {
  vi.restoreAllMocks();
});

const MALFORMED_TOKENS: [string, string][] = [
  ['短い', 'abc'],
  ['44 文字', `${TOKEN}A`],
  ['42 文字', TOKEN.slice(0, 42)],
  ['base64url にない文字（+）', `${TOKEN.slice(0, 42)}+`],
  ['base64url にない文字（=）', `${TOKEN.slice(0, 42)}=`],
  ['空', ''],
];

describe('GET /api/attendance-answer/[token]', () => {
  test.each(MALFORMED_TOKENS)('形の違うトークン（%s）は DB に問い合わせずに 404', async (_label, token) => {
    const admin = setAdmin();

    const res = await GET(getRequest(token), makeParams(token));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.answerLinkNotFound);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(admin.from).not.toHaveBeenCalled();
  });

  test('未発行・作り直し前のトークンは 404', async () => {
    const admin = setAdmin({ attendance_answer_links: [{ data: null }] });

    const res = await GET(getRequest(), makeParams());

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.answerLinkNotFound);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    // 生のトークンではなく SHA-256 で引く
    expect(admin.calls.attendance_answer_links.eq).toContainEqual(['token_hash', sha256(TOKEN)]);
    expect(admin.calls.attendance_answer_links.eq.some(([col]) => col === 'token')).toBe(false);
  });

  test('調整さんの出欠表を指すトークンは 404（出欠表を読まない）', async () => {
    const admin = setAdmin({
      attendance_answer_links: [{ data: { sheet_id: SHEET, org_id: ORG } }],
      attendance_sheets: [{ data: null }],
    });

    const res = await GET(getRequest(), makeParams());

    expect(res.status).toBe(404);
    expect(admin.calls.attendance_sheets.eq).toContainEqual(['source', 'app']);
    expect(admin.calls.attendance_responses).toBeUndefined();
    expect(admin.calls.players).toBeUndefined();
  });

  test('かるた会名・出欠表の名前・候補・全員の回答・選手の名前だけを返す（読み・級・選手 ID は返さない）', async () => {
    const admin = setAdmin({
      ...LINK_FOUND,
      organizations: [{ data: { name: '〇〇かるた会' } }],
      attendance_choices: [
        {
          data: [
            { id: C2, position: 1, label: '12/9(水)', date: '2026-12-09', time_label: null },
            { id: C1, position: 0, label: '12/2(水) 18:00-19:30', date: '2026-12-02', time_label: '18:00-19:30' },
          ],
        },
      ],
      attendance_responses: [
        { data: [{ id: 'r1', name: '山田太郎', comment: '遅れます', answers: [1, 3], player_id: 'p-yamada' }] },
      ],
      players: [
        {
          data: [
            { id: 'p-yamada', name: '山田太郎', name_kana: 'やまだたろう', grade: 'A', category: '一般' },
            { id: 'p-tanaka', name: '田中一郎', name_kana: 'たなかいちろう', grade: 'B', category: '学生' },
          ],
        },
      ],
    });

    const res = await GET(getRequest(), makeParams());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(Object.keys(body).sort()).toEqual(['choices', 'orgName', 'playerNames', 'responses', 'title']);
    expect(body).toEqual({
      orgName: '〇〇かるた会',
      title: '2026年12月の練習',
      choices: [
        { id: C1, position: 0, label: '12/2(水) 18:00-19:30' },
        { id: C2, position: 1, label: '12/9(水)' },
      ],
      responses: [{ id: 'r1', name: '山田太郎', comment: '遅れます', answers: [1, 3] }],
      playerNames: ['山田太郎', '田中一郎'],
    });
    const text = JSON.stringify(body);
    for (const leaked of ['やまだたろう', 'p-yamada', 'p-tanaka', '一般', '学生']) {
      expect(text).not.toContain(leaked);
    }
    // トークンが指すかるた会・出欠表のデータだけを読む
    expect(admin.calls.attendance_responses.eq).toContainEqual(['org_id', ORG]);
    expect(admin.calls.attendance_responses.eq).toContainEqual(['sheet_id', SHEET]);
    expect(admin.calls.players.eq).toContainEqual(['org_id', ORG]);
    expect(admin.calls.players.is).toContainEqual(['deleted_at', null]);
  });

  test('読み込みに失敗したら 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setAdmin({ attendance_answer_links: [{ data: null, error: { message: 'fail' } }] });

    const res = await GET(getRequest(), makeParams());

    expect(res.status).toBe(500);
  });
});

describe('POST /api/attendance-answer/[token]', () => {
  test.each(MALFORMED_TOKENS)('形の違うトークン（%s）は DB に問い合わせずに 404', async (_label, token) => {
    const admin = setAdmin();

    const res = await POST(postRequest(VALID_ANSWER, token), makeParams(token));

    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(admin.from).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('未発行・作り直し前のトークンは 404 で保存しない', async () => {
    const admin = setAdmin({ attendance_answer_links: [{ data: null }] });

    const res = await POST(postRequest(VALID_ANSWER), makeParams());

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.answerLinkNotFound);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('調整さんの出欠表を指すトークンは 404 で保存しない', async () => {
    const admin = setAdmin({
      attendance_answer_links: [{ data: { sheet_id: SHEET, org_id: ORG } }],
      attendance_sheets: [{ data: null }],
    });

    const res = await POST(postRequest(VALID_ANSWER), makeParams());

    expect(res.status).toBe(404);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('トークンが指す出欠表に，操作者無しの service role で回答を保存する', async () => {
    const admin = setAdmin({ ...LINK_FOUND, players: [{ data: [{ id: 'p-yamada', name: '山田太郎', name_kana: 'やまだたろう' }] }] });

    const res = await POST(postRequest({ ...VALID_ANSWER, name: '  山田太郎  ' }), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    // 変更履歴の操作者は無し（「システム」）
    const adminCalls = vi.mocked(createAdminClient).mock.calls;
    expect(adminCalls.length).toBeGreaterThan(0);
    for (const args of adminCalls) expect(args[0]).toBeUndefined();
    expect(admin.rpc).toHaveBeenCalledWith(
      'save_attendance_response',
      expect.objectContaining({
        p_org_id: ORG,
        p_sheet_id: SHEET,
        // 同じ名前の回答は上書き（回答 ID は指定しない）
        p_response_id: null,
        p_name: '山田太郎',
        p_comment: '遅れます',
        p_answers: { [C1]: 1, [C2]: 3 },
        p_player_id: 'p-yamada',
      }),
    );
  });

  test('ボディに別のかるた会・出欠表を書いても，トークンが指す出欠表に保存する', async () => {
    const admin = setAdmin();

    await POST(
      postRequest({ ...VALID_ANSWER, org_id: 'org-EVIL', orgId: 'org-EVIL', sheetId: 'x' }),
      makeParams(),
    );

    const args = admin.rpc.mock.calls[0][1];
    expect(args.p_org_id).toBe(ORG);
    expect(args.p_sheet_id).toBe(SHEET);
    expect(args.p_response_id).toBeNull();
  });

  describe('responseId（表の名前を押して直す回答．Issue #415）', () => {
    const RESPONSE = '00000000-0000-4000-8000-0000000000e1';

    test('付けると，名前を変えてもその回答の書き換えとして，トークンが指す出欠表に保存する', async () => {
      const admin = setAdmin();

      const res = await POST(
        postRequest({ ...VALID_ANSWER, name: '山田次郎', responseId: RESPONSE, orgId: 'org-EVIL', sheetId: 'x' }),
        makeParams(),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true });
      expect(admin.rpc).toHaveBeenCalledTimes(1);
      expect(admin.rpc).toHaveBeenCalledWith(
        'save_attendance_response',
        expect.objectContaining({ p_org_id: ORG, p_sheet_id: SHEET, p_response_id: RESPONSE, p_name: '山田次郎' }),
      );
    });

    test.each([
      ['UUID でない文字列', 'y'],
      ['空文字', ''],
      ['null', null],
      ['数値', 1],
      ['配列', [RESPONSE]],
      ['後ろに余分な文字', `${RESPONSE}0`],
    ])('UUID の形でない（%s）なら 400 で保存しない', async (_label, responseId) => {
      const admin = setAdmin();

      const res = await POST(postRequest({ ...VALID_ANSWER, responseId }), makeParams());

      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.invalidAnswers);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(admin.rpc).not.toHaveBeenCalled();
    });

    test.each([
      ['その出欠表に無い回答', 'attendance_response_not_found', 404, ATTENDANCE_MESSAGES.responseNotFound],
      ['変えた名前の回答がほかにある', 'attendance_name_taken', 409, ATTENDANCE_MESSAGES.nameTaken],
    ])('%s（%s）は %i で，新しい回答として保存し直さない', async (_label, raised, status, message) => {
      const admin = setAdmin(LINK_FOUND, { error: { message: raised } });

      const res = await POST(postRequest({ ...VALID_ANSWER, responseId: RESPONSE }), makeParams());

      expect(res.status).toBe(status);
      expect((await res.json()).error).toBe(message);
      expect(admin.rpc).toHaveBeenCalledTimes(1);
    });
  });

  test('コメントは省略でき，空なら null', async () => {
    const admin = setAdmin();

    const res = await POST(postRequest({ name: '山田太郎', comment: '   ', answers: {} }), makeParams());

    expect(res.status).toBe(200);
    expect(admin.rpc.mock.calls[0][1].p_comment).toBeNull();
  });

  test('名前は 100 文字・コメントは 1000 文字まで受け付ける', async () => {
    const admin = setAdmin();

    const res = await POST(
      postRequest({ name: 'あ'.repeat(100), comment: 'い'.repeat(1000), answers: { [C1]: 0, [C2]: 2 } }),
      makeParams(),
    );

    expect(res.status).toBe(200);
    expect(admin.rpc).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['名前が無い', { answers: {} }, ATTENDANCE_MESSAGES.nameRequired],
    ['名前が空白だけ', { name: '   ', answers: {} }, ATTENDANCE_MESSAGES.nameRequired],
    ['名前が 101 文字', { name: 'あ'.repeat(101), answers: {} }, ATTENDANCE_MESSAGES.nameTooLong],
    ['名前が文字列でない', { name: 123, answers: {} }, ATTENDANCE_MESSAGES.nameRequired],
    ['コメントが 1001 文字', { name: 'a', comment: 'い'.repeat(1001), answers: {} }, ATTENDANCE_MESSAGES.commentTooLong],
    ['コメントが文字列でない', { name: 'a', comment: 1, answers: {} }, ATTENDANCE_MESSAGES.invalidAnswers],
    ['回答が無い', { name: 'a' }, ATTENDANCE_MESSAGES.invalidAnswers],
    ['回答が配列', { name: 'a', answers: [1] }, ATTENDANCE_MESSAGES.invalidAnswers],
    ['回答の値が 4', { name: 'a', answers: { [C1]: 4 } }, ATTENDANCE_MESSAGES.invalidAnswers],
    ['回答の値が -1', { name: 'a', answers: { [C1]: -1 } }, ATTENDANCE_MESSAGES.invalidAnswers],
    ['回答の値が小数', { name: 'a', answers: { [C1]: 1.5 } }, ATTENDANCE_MESSAGES.invalidAnswers],
    ['回答の値が文字列', { name: 'a', answers: { [C1]: '1' } }, ATTENDANCE_MESSAGES.invalidAnswers],
    ['候補 ID が UUID でない', { name: 'a', answers: { 'not-uuid': 1 } }, ATTENDANCE_MESSAGES.invalidAnswers],
    ['名前に NUL', { name: 'a\u0000', answers: {} }, ATTENDANCE_MESSAGES.invalidAnswers],
    [
      '回答が 201 件',
      {
        name: 'a',
        answers: Object.fromEntries(
          Array.from({ length: 201 }, (_, i) => [`00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`, 1]),
        ),
      },
      ATTENDANCE_MESSAGES.invalidAnswers,
    ],
  ])('入力が正しくない（%s）と 400 で保存しない', async (_label, body, message) => {
    const admin = setAdmin();

    const res = await POST(postRequest(body), makeParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('回答が 200 件までなら受け付ける', async () => {
    const admin = setAdmin();
    const answers = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [`00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`, 1]),
    );

    const res = await POST(postRequest({ name: 'a', answers }), makeParams());

    expect(res.status).toBe(200);
    expect(admin.rpc).toHaveBeenCalledTimes(1);
  });

  test('壊れた JSON は 400 で保存しない', async () => {
    const admin = setAdmin();

    const res = await POST(postRequest('{"name":', TOKEN, true), makeParams());

    expect(res.status).toBe(400);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each([
    ['候補が変わった', 'attendance_choices_changed', 409, ATTENDANCE_MESSAGES.choicesChanged],
    ['今の候補にない ID', 'attendance_choice_not_found', 409, ATTENDANCE_MESSAGES.choiceNotFound],
    ['回答者が 300 人を超える', 'attendance_too_many_responses', 400, ATTENDANCE_MESSAGES.tooManyResponses],
  ])('%s（DB 関数のエラー）は定型の応答（%s）にする', async (_label, raised, status, message) => {
    setAdmin(LINK_FOUND, { error: { message: raised } });

    const res = await POST(postRequest(VALID_ANSWER), makeParams());

    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(message);
  });

  test('想定外の DB エラーは中身を出さずに 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setAdmin(LINK_FOUND, { error: { message: 'relation "secret_table" does not exist' } });

    const res = await POST(postRequest(VALID_ANSWER), makeParams());
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('secret_table');
  });
});

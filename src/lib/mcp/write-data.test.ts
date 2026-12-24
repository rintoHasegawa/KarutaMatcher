// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test, vi } from 'vitest';

import { MCP_MESSAGES } from '@/constants/mcp';
import type { Database } from '@/types/database';

import { McpDataError } from './tool-data';
import { createPlayer, recordMatchResults, updatePlayer } from './write-data';

/**
 * 仕様（TECH_01「書き込みの許可とツール（段階 3）」）:
 * DB 関数が返す理由のコードを日本語の説明にする。DB 関数に渡す引数・結果の囲みは route.test.ts で確かめる
 */

const ORG_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const PLAYER_ID = '22222222-3333-4444-8555-666666666666';

function clientReturning(data: unknown, error: unknown = null) {
  return { rpc: vi.fn().mockResolvedValue({ data, error }) } as unknown as SupabaseClient<Database>;
}

const record = (data: unknown) => recordMatchResults(clientReturning(data), ORG_ID, []);
const create = (data: unknown) => createPlayer(clientReturning(data), ORG_ID, {}, false);
const update = (data: unknown) => updatePlayer(clientReturning(data), ORG_ID, PLAYER_ID, {});

describe('recordMatchResults', () => {
  test.each([
    ['not_found', /見つかりません/],
    ['duplicate', /2 回指定/],
    ['locked', /保護/],
    ['winner_not_in_match', /2 人のどちらでもありません/],
    ['card_diff_invalid', /枚数差は 0〜50/],
    ['note_invalid', /備考は 200 文字以内/],
    ['needs_confirmation', /既に記録がある.*overwrite_from/],
    ['changed_since_confirmation', /overwrite_from と違う.*もう一度/],
  ])('記録できない理由 %s に日本語の説明を付ける', async (reason, message) => {
    const outcome = await record({ status: 'rejected', problems: [{ match_id: null, reason }] });

    expect(outcome).toMatchObject({
      ok: false,
      message: expect.stringMatching(/1 件も保存していません/),
      data: { problems: [{ match_id: null, reason, message: expect.stringMatching(message) }] },
    });
  });

  test('複数の理由を，渡された順にすべて返す', async () => {
    const outcome = await record({
      status: 'rejected',
      problems: [
        { match_id: 'm1', reason: 'locked' },
        { match_id: 'm2', reason: 'not_found' },
      ],
    });

    expect((outcome as { data: { problems: { match_id: string }[] } }).data.problems.map((p) => p.match_id)).toEqual(['m1', 'm2']);
  });

  test('件数・形の誤り（invalid_input）は，何も変更していないことを伝える', async () => {
    expect(await record({ status: 'invalid_input' })).toEqual({ ok: false, message: MCP_MESSAGES.invalidResults });
    expect(MCP_MESSAGES.invalidResults).toMatch(/1〜50 件.*何も変更していません/);
  });
});

describe.each([
  ['createPlayer', create],
  ['updatePlayer', update],
])('%s: 入力の誤り', (_name, call) => {
  test.each([
    ['name', 'required', /名前は必須/],
    ['name', 'too_long', /名前は\d+文字以内/],
    ['name_kana', 'required', /よみは必須/],
    ['name_kana', 'too_long', /よみは\d+文字以内/],
    ['name_kana', 'not_hiragana', /ひらがな/],
    ['rank', 'invalid', /級は A・B・C・D・E・F/],
    ['is_guest', 'invalid', /ゲスト/],
    ['is_active', 'invalid', /アクティブ/],
    ['guest_org_name', 'invalid', /所属かるた会/],
    ['guest_org_name', 'too_long', /所属かるた会は\d+文字以内/],
    ['guest_org_name', 'requires_guest', /ゲストの選手だけ/],
  ])('%s.%s に日本語の説明を付ける', async (field, reason, message) => {
    expect(await call({ status: 'invalid_input', problems: [{ field, reason }] })).toMatchObject({
      ok: false,
      message: expect.stringMatching(/保存していません/),
      data: { problems: [{ field, reason, message: expect.stringMatching(message) }] },
    });
  });

  test('この会に無い区分なら，選べる区分を返す', async () => {
    const problem = { field: 'grade', reason: 'not_found', available_grades: ['大学生', '社会人'] };

    expect(await call({ status: 'invalid_input', problems: [problem] })).toMatchObject({
      ok: false,
      data: { problems: [{ ...problem, message: expect.stringMatching(/available_grades/) }] },
    });
  });
});

describe('updatePlayer', () => {
  test('変える項目が無ければ，1 つ以上指定するよう返す', async () => {
    expect(await update({ status: 'invalid_input', problems: [] })).toEqual({
      ok: false,
      message: MCP_MESSAGES.noPlayerChanges,
    });
  });
});

test.each([
  ['recordMatchResults', (c: SupabaseClient<Database>) => recordMatchResults(c, ORG_ID, [])],
  ['createPlayer', (c: SupabaseClient<Database>) => createPlayer(c, ORG_ID, {}, false)],
  ['updatePlayer', (c: SupabaseClient<Database>) => updatePlayer(c, ORG_ID, PLAYER_ID, {})],
])('%s: DB のエラーは McpDataError（呼び出し側で定型文にする）', async (_name, call) => {
  await expect(call(clientReturning(null, { message: 'boom' }))).rejects.toBeInstanceOf(McpDataError);
});

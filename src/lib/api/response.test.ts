// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';

import { API_MESSAGES } from '@/constants/messages';

import { errorResponse, serverError } from './response';

/**
 * 仕様（SPEC_01「変更系（mutation）の契約」）:
 * 500 応答の本文には DB のエラー文（制約名・テーブル名等の内部情報）を入れない．
 * 詳細は console.error でサーバーログに出し，本文は定型文を返す．
 */
describe('serverError', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('ステータス 500 で，本文は定型文 { error: API_MESSAGES.unexpectedError } になる', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = serverError({ message: 'duplicate key value violates unique constraint "players_pkey"' });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
  });

  test('定型文は「予期しないエラーが発生しました」である', () => {
    expect(API_MESSAGES.unexpectedError).toBe('予期しないエラーが発生しました');
  });

  test('本文に元のエラー文（制約名・テーブル名）を含まない', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const dbMessage = 'insert or update on table "grade_options" violates foreign key constraint "grade_options_template_id_fkey"';

    const res = serverError({ message: dbMessage });
    const text = await res.text();

    expect(text).not.toContain(dbMessage);
    expect(text).not.toContain('grade_options');
    expect(text).not.toContain('fkey');
  });

  test('元のエラーを console.error でサーバーログに出す', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = { message: 'db error detail', code: '23505' };

    serverError(error);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]).toContain(error);
  });
});

describe('errorResponse', () => {
  test('指定したステータスで，本文は { error: メッセージ } になる', async () => {
    const res = errorResponse(409, '競合しました');

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: '競合しました' });
  });
});

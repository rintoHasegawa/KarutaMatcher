// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { API_MESSAGES } from '@/constants/messages';

import { attendanceRpcErrorResponse } from './attendance-error';

/**
 * 仕様（SPEC_01「出欠」の API 表・「アプリの出欠表」，SPEC_02「出欠の回答用 URL」）:
 * - 回答の画面を開いた後に候補が変わり，今の候補にない ID が来たら 409（読み込み直してもらう）
 * - 名前を別の回答と同じにすると 409
 * - 編集を開いている間にほかの人が名前・候補を変えていたら 409（Issue #415）
 * - 調整さんの出欠表に対するアプリの出欠表の操作は 400
 * - 回答者は 300 人まで
 * - それ以外の DB エラーは内部情報のため 500 の定型文（SPEC_01「変更系（mutation）の契約」）
 */
describe('attendanceRpcErrorResponse', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test.each([
    ['attendance_sheet_not_found', 404, ATTENDANCE_MESSAGES.notFound],
    ['attendance_sheet_not_app', 400, ATTENDANCE_MESSAGES.notAppSheet],
    ['attendance_sheet_not_chouseisan', 400, ATTENDANCE_MESSAGES.notChouseisanSheet],
    ['attendance_sheet_changed', 409, ATTENDANCE_MESSAGES.sheetChanged],
    ['attendance_choice_not_found', 409, ATTENDANCE_MESSAGES.choiceNotFound],
    ['attendance_choices_changed', 409, ATTENDANCE_MESSAGES.choicesChanged],
    ['attendance_response_not_found', 404, ATTENDANCE_MESSAGES.responseNotFound],
    ['attendance_name_taken', 409, ATTENDANCE_MESSAGES.nameTaken],
    ['attendance_too_many_responses', 400, ATTENDANCE_MESSAGES.tooManyResponses],
  ])('%s は %i とメッセージを返す', async (raised, status, message) => {
    const res = attendanceRpcErrorResponse({ message: raised });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: message });
  });

  test('メッセージは利用者向けの文（DB の識別子をそのまま返さない）', async () => {
    const res = attendanceRpcErrorResponse({ message: 'attendance_choices_changed' });
    const body = (await res.json()) as { error: string };
    expect(body.error).not.toMatch(/attendance_/);
    expect(body.error).toMatch(/読み込み直/);
  });

  test('知らない DB エラーは 500 の定型文にし，元の文を本文に含めない', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = 'duplicate key value violates unique constraint "attendance_responses_sheet_id_name_key_key"';
    const res = attendanceRpcErrorResponse({ message: raw });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: API_MESSAGES.unexpectedError });
    expect(JSON.stringify(body)).not.toContain('attendance_responses');
    expect(spy).toHaveBeenCalled();
  });

  test.each(['', 'ATTENDANCE_SHEET_NOT_FOUND', ' attendance_sheet_not_found', 'toString', '__proto__', 'constructor'])(
    '完全一致しない・プロトタイプの名前 %j は 500',
    async (raised) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = attendanceRpcErrorResponse({ message: raised });
      expect(res.status).toBe(500);
    },
  );
});

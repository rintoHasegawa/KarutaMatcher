// @vitest-environment node
import { describe, expect, test } from 'vitest';

import {
  APP_RESPONSE_ID_PREFIX,
  ATTENDANCE_ANSWER_PAGE_PREFIX,
  ATTENDANCE_ANSWER_TOKEN_BYTES,
  ATTENDANCE_COMMENT_MAX_LENGTH,
  ATTENDANCE_NAME_MAX_LENGTH,
  ATTENDANCE_SOURCE,
  attendanceAnswerPath,
  isAttendanceAnswerPath,
} from './attendance';

/**
 * 仕様（SPEC_01「アプリの出欠表（Issue #274）」，SPEC_02「出欠の回答用 URL」）:
 * 回答用ページは /a/<トークン>（ログイン不要）．トークンは base64url 43 文字．
 * 取り込み元は chouseisan / app．アプリの回答者 ID は app: + 乱数
 */
const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';

describe('出欠の定数（Issue #274）', () => {
  test('取り込み元は chouseisan と app', () => {
    expect(ATTENDANCE_SOURCE).toEqual({ CHOUSEISAN: 'chouseisan', APP: 'app' });
  });

  test('アプリの回答者 ID の接頭辞は app:', () => {
    expect(APP_RESPONSE_ID_PREFIX).toBe('app:');
  });

  test('トークンは 32 バイト・回答用ページは /a/', () => {
    expect(ATTENDANCE_ANSWER_TOKEN_BYTES).toBe(32);
    expect(ATTENDANCE_ANSWER_PAGE_PREFIX).toBe('/a/');
  });

  test('名前 100 文字・コメント 1000 文字', () => {
    expect(ATTENDANCE_NAME_MAX_LENGTH).toBe(100);
    expect(ATTENDANCE_COMMENT_MAX_LENGTH).toBe(1000);
  });
});

describe('attendanceAnswerPath', () => {
  test('/a/<トークン> を作る', () => {
    expect(TOKEN).toHaveLength(43);
    expect(attendanceAnswerPath(TOKEN)).toBe(`/a/${TOKEN}`);
  });

  test('作ったパスは isAttendanceAnswerPath を満たす', () => {
    expect(isAttendanceAnswerPath(attendanceAnswerPath(TOKEN))).toBe(true);
  });
});

describe('isAttendanceAnswerPath', () => {
  test('/a/<base64url 43 文字> は回答用ページ', () => {
    expect(isAttendanceAnswerPath(`/a/${TOKEN}`)).toBe(true);
  });

  test.each([
    ['/a/'],
    ['/a'],
    [`/a/${TOKEN.slice(1)}`],
    [`/a/${TOKEN}x`],
    [`/a/${TOKEN}/`],
    [`/a/${TOKEN}/edit`],
    [`/a/${TOKEN.slice(1)}=`],
    [`/a/${TOKEN.slice(1)}.`],
    [`/A/${TOKEN}`],
    [`/ab/${TOKEN}`],
    [`/x/a/${TOKEN}`],
    [`//a/${TOKEN}`],
    ['/a/..%2F..%2Fsettings'],
    [`/o/a/${TOKEN}`],
  ])('%s は回答用ページではない', (path) => {
    expect(isAttendanceAnswerPath(path)).toBe(false);
  });
});

import { beforeEach, describe, expect, test } from 'vitest';

import { ATTENDANCE_NAME_MAX_LENGTH } from '@/constants/attendance';

import {
  clearAttendanceRegisterName,
  readAttendanceRegisterName,
  saveAttendanceRegisterName,
} from './attendance-register-name';

/** 仕様（SPEC_01「出欠 > 選手として登録」/ Issue #402）: 調整さんの名前は URL でなく sessionStorage で選手登録へ渡す */
describe('attendance-register-name', () => {
  beforeEach(() => sessionStorage.clear());

  test('保存した名前を読め，読んでも消えず，消すと null になる', () => {
    saveAttendanceRegisterName(' 山田 太郎 ');
    expect(readAttendanceRegisterName()).toBe('山田 太郎');
    expect(readAttendanceRegisterName()).toBe('山田 太郎');
    clearAttendanceRegisterName();
    expect(readAttendanceRegisterName()).toBeNull();
  });

  test('空白だけ・長すぎる名前は無いものとして扱う', () => {
    saveAttendanceRegisterName('　 ');
    expect(readAttendanceRegisterName()).toBeNull();
    saveAttendanceRegisterName('あ'.repeat(ATTENDANCE_NAME_MAX_LENGTH));
    expect(readAttendanceRegisterName()).toHaveLength(ATTENDANCE_NAME_MAX_LENGTH);
    saveAttendanceRegisterName('あ'.repeat(ATTENDANCE_NAME_MAX_LENGTH + 1));
    expect(readAttendanceRegisterName()).toBeNull();
  });
});

// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { ATTENDANCE_NAME_PARAM, RETURN_TO_PARAM } from '@/constants/attendance';

import {
  createAttendanceNameMatcher,
  newPlayerFromAttendancePath,
  normalizeAttendanceName,
  type AttendanceMatchPlayer,
} from './attendance-name';

describe('normalizeAttendanceName', () => {
  test('半角・全角の空白を取り除く', () => {
    expect(normalizeAttendanceName('札幌　花子')).toBe('札幌花子');
    expect(normalizeAttendanceName('札幌 花子')).toBe('札幌花子');
    expect(normalizeAttendanceName(' 札幌花子 ')).toBe('札幌花子');
  });

  test('中黒を取り除く', () => {
    expect(normalizeAttendanceName('ジョン・ドウ')).toBe(normalizeAttendanceName('ジョンドウ'));
  });

  test('カタカナをひらがなにする', () => {
    expect(normalizeAttendanceName('サッポロ ハナコ')).toBe('さっぽろはなこ');
  });

  test('半角カタカナも全角に揃えてからひらがなにする（NFKC）', () => {
    expect(normalizeAttendanceName('ｻｯﾎﾟﾛ ﾊﾅｺ')).toBe('さっぽろはなこ');
  });

  test('全角英数字を半角にし，英字を小文字にする', () => {
    expect(normalizeAttendanceName('ＴＡＲＯ１')).toBe('taro1');
    expect(normalizeAttendanceName('Taro')).toBe('taro');
  });

  test('空白だけの名前は空文字', () => {
    expect(normalizeAttendanceName('　 ')).toBe('');
  });

  test('表記の揺れがある名前同士が同じ文字列になる', () => {
    expect(normalizeAttendanceName('札幌　花子')).toBe(normalizeAttendanceName('札幌花子'));
    expect(normalizeAttendanceName('サッポロ ハナコ')).toBe(normalizeAttendanceName('さっぽろはなこ'));
  });

  test('別の名前は別の文字列になる', () => {
    expect(normalizeAttendanceName('札幌花子')).not.toBe(normalizeAttendanceName('札幌花代'));
  });
});

describe('normalizeAttendanceName（上限を超える名前の切り詰め）', () => {
  test('上限の境目に絵文字があっても，絵文字の途中で切らない', () => {
    expect(normalizeAttendanceName(`${'名'.repeat(99)}😀`)).toBe('名'.repeat(99));
  });
});

describe('createAttendanceNameMatcher', () => {
  const p = (id: string, name: string, name_kana: string): AttendanceMatchPlayer => ({ id, name, name_kana });

  test('選手の名前と完全一致すれば matched', () => {
    const match = createAttendanceNameMatcher([p('a', '札幌花子', 'さっぽろはなこ')]);
    expect(match('札幌花子')).toEqual({ nameKey: '札幌花子', playerId: 'a', status: 'matched' });
  });

  test('空白の有無・全角半角の違いがあっても一致する', () => {
    const match = createAttendanceNameMatcher([p('a', '札幌花子', 'さっぽろはなこ')]);
    expect(match('札幌　花子')).toMatchObject({ playerId: 'a', status: 'matched' });
    expect(match(' 札幌 花子 ')).toMatchObject({ playerId: 'a', status: 'matched' });
  });

  test('読みと一致しても matched（カタカナで書かれていても）', () => {
    const match = createAttendanceNameMatcher([p('a', '札幌花子', 'さっぽろはなこ')]);
    expect(match('さっぽろ はなこ')).toMatchObject({ playerId: 'a', status: 'matched' });
    expect(match('サッポロハナコ')).toMatchObject({ playerId: 'a', status: 'matched' });
  });

  test('部分一致（姓だけ）では当てない', () => {
    const match = createAttendanceNameMatcher([p('a', '札幌花子', 'さっぽろはなこ')]);
    expect(match('札幌')).toMatchObject({ playerId: null, status: 'unmatched' });
    expect(match('札幌花子さん')).toMatchObject({ playerId: null, status: 'unmatched' });
  });

  test('一致する選手がいなければ unmatched', () => {
    const match = createAttendanceNameMatcher([p('a', '札幌花子', 'さっぽろはなこ')]);
    expect(match('函館次郎')).toEqual({ nameKey: '函館次郎', playerId: null, status: 'unmatched' });
  });

  test('同姓同名の選手が 2 人いれば ambiguous（どちらにも当てない）', () => {
    const match = createAttendanceNameMatcher([
      p('a', '札幌花子', 'さっぽろはなこ'),
      p('b', '札幌花子', 'さっぽろはなこ'),
    ]);
    expect(match('札幌花子')).toEqual({ nameKey: '札幌花子', playerId: null, status: 'ambiguous' });
  });

  test('ある選手の名前と別の選手の読みが同じになるときも ambiguous', () => {
    const match = createAttendanceNameMatcher([p('a', 'はなこ', 'はなこ'), p('b', '花子', 'はなこ')]);
    expect(match('はなこ')).toMatchObject({ playerId: null, status: 'ambiguous' });
    // 漢字の名前は 1 人にしか当たらない
    expect(match('花子')).toMatchObject({ playerId: 'b', status: 'matched' });
  });

  test('同じ選手の名前と読みが両方一致しても 1 人として matched', () => {
    const match = createAttendanceNameMatcher([p('a', 'はなこ', 'はなこ')]);
    expect(match('はなこ')).toMatchObject({ playerId: 'a', status: 'matched' });
  });

  test('選手がいなければすべて unmatched', () => {
    const match = createAttendanceNameMatcher([]);
    expect(match('札幌花子')).toMatchObject({ playerId: null, status: 'unmatched' });
  });

  test('空白だけの名前は，読みが空の選手がいても当てない', () => {
    const match = createAttendanceNameMatcher([p('a', '札幌花子', '')]);
    expect(match('　')).toMatchObject({ playerId: null, status: 'unmatched' });
  });

  test('多数の名前を同じ照合関数で照合できる', () => {
    const match = createAttendanceNameMatcher([
      p('a', '札幌花子', 'さっぽろはなこ'),
      p('b', '函館次郎', 'はこだてじろう'),
    ]);
    expect(['札幌 花子', 'ハコダテ ジロウ', '小樽三郎'].map((n) => match(n).status)).toEqual([
      'matched',
      'matched',
      'unmatched',
    ]);
  });
});

describe('newPlayerFromAttendancePath', () => {
  const ORG = '11111111-1111-4111-8111-111111111111';

  test('かるた会の選手登録画面へ，名前と戻り先をクエリで渡す', () => {
    const path = newPlayerFromAttendancePath(ORG, '札幌花子', `/o/${ORG}/attendance/x`);
    const url = new URL(path, 'http://example.invalid');
    expect(url.pathname).toBe(`/o/${ORG}/players/new`);
    expect(url.searchParams.get(ATTENDANCE_NAME_PARAM)).toBe('札幌花子');
    expect(url.searchParams.get(RETURN_TO_PARAM)).toBe(`/o/${ORG}/attendance/x`);
  });

  test('クエリのキーは attendanceName と returnTo', () => {
    const path = newPlayerFromAttendancePath(ORG, 'a', `/o/${ORG}`);
    const url = new URL(path, 'http://example.invalid');
    expect(url.searchParams.has('attendanceName')).toBe(true);
    expect(url.searchParams.has('returnTo')).toBe(true);
  });

  test('& や # を含む名前・戻り先も壊れずに渡る', () => {
    const returnTo = `/o/${ORG}/matches?a=1&b=2#x`;
    const path = newPlayerFromAttendancePath(ORG, 'A&B #1', returnTo);
    const url = new URL(path, 'http://example.invalid');
    expect(url.pathname).toBe(`/o/${ORG}/players/new`);
    expect(url.hash).toBe('');
    expect(url.searchParams.get(ATTENDANCE_NAME_PARAM)).toBe('A&B #1');
    expect(url.searchParams.get(RETURN_TO_PARAM)).toBe(returnTo);
  });
});

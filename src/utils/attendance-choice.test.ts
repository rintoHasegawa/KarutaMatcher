// @vitest-environment node
import { describe, expect, test } from 'vitest';

import {
  ATTENDANCE_ANSWER,
  ATTENDANCE_COMMENT_MAX_LENGTH,
  ATTENDANCE_MAX_CHOICES,
  ATTENDANCE_MESSAGES,
  ATTENDANCE_NAME_MAX_LENGTH,
  ATTENDANCE_TITLE_MAX_LENGTH,
} from '@/constants/attendance';

import {
  answersByChoiceId,
  formatAttendanceChoiceLabel,
  isValidDateKey,
  parseAnswerInput,
  parseAppSheetInput,
  parseExpectedAppSheet,
  sortAppAttendanceChoices,
} from './attendance-choice';

/**
 * 仕様（SPEC_01「attendance_choices」「アプリの出欠表（Issue #274）」，SPEC_02「出欠の回答用 URL」）:
 * - 候補の label は日付と時間帯から「12/2(水) 18:00-19:30」の形で作る．date は必須
 * - position は変えず，表示は日付 → 時間帯 → 足した順
 * - 回答の入力: 名前は必須・100 文字以内，コメントは 1000 文字以内，回答は { <候補 ID（UUID）>: 0〜3 } で 200 件まで
 * - 編集を始めたときの内容（expected．Issue #415）は { title, choices: [{ id, date, timeLabel }] }．形が不正なら受け付けない
 */

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const C3 = '33333333-3333-4333-8333-333333333333';

describe('isValidDateKey', () => {
  test.each(['2026-12-02', '2027-01-31', '2028-02-29', '2000-02-29'])('実在する日 %s は受け付ける', (v) => {
    expect(isValidDateKey(v)).toBe(true);
  });

  test.each(['2027-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '1900-02-29', '0000-01-01'])(
    '実在しない日 %s は受け付けない',
    (v) => {
      expect(isValidDateKey(v)).toBe(false);
    },
  );

  test.each(['2026/12/02', '2026-1-2', '20261202', '', ' 2026-12-02', '2026-12-02T00:00:00Z', '12/2'])(
    'YYYY-MM-DD の形でない %j は受け付けない',
    (v) => {
      expect(isValidDateKey(v)).toBe(false);
    },
  );

  test.each([null, undefined, 20261202, {}, []])('文字列でない %j は受け付けない', (v) => {
    expect(isValidDateKey(v)).toBe(false);
  });
});

describe('formatAttendanceChoiceLabel', () => {
  test('日付と時間帯から「12/2(水) 18:00-19:30」の形を作る', () => {
    expect(formatAttendanceChoiceLabel('2026-12-02', '18:00-19:30')).toBe('12/2(水) 18:00-19:30');
  });

  test('時間帯が無ければ日付と曜日だけ', () => {
    expect(formatAttendanceChoiceLabel('2026-12-02', null)).toBe('12/2(水)');
    expect(formatAttendanceChoiceLabel('2026-12-02', '')).toBe('12/2(水)');
  });

  test('月・日は 0 埋めしない．曜日は日〜土', () => {
    expect(formatAttendanceChoiceLabel('2027-01-03', null)).toBe('1/3(日)');
    expect(formatAttendanceChoiceLabel('2027-01-09', null)).toBe('1/9(土)');
    expect(formatAttendanceChoiceLabel('2027-01-04', '9:00')).toBe('1/4(月) 9:00');
  });
});

describe('sortAppAttendanceChoices', () => {
  test('日付 → 時間帯 → 足した順（position）に並べる', () => {
    const choices = [
      { id: 'a', date: '2026-12-09', timeLabel: '18:00-19:30', position: 0 },
      { id: 'b', date: '2026-12-02', timeLabel: '19:30-21:00', position: 1 },
      { id: 'c', date: '2026-12-02', timeLabel: '18:00-19:30', position: 2 },
      { id: 'd', date: '2026-12-02', timeLabel: '18:00-19:30', position: 3 },
    ];
    expect(sortAppAttendanceChoices(choices).map((c) => c.id)).toEqual(['c', 'd', 'b', 'a']);
  });

  test('時間帯の無い候補は同じ日の時間帯のある候補より前', () => {
    const choices = [
      { id: 'a', date: '2026-12-02', timeLabel: '18:00', position: 0 },
      { id: 'b', date: '2026-12-02', timeLabel: null, position: 1 },
    ];
    expect(sortAppAttendanceChoices(choices).map((c) => c.id)).toEqual(['b', 'a']);
  });

  test('position を書き換えず，元の配列も変えない', () => {
    const choices = [
      { id: 'a', date: '2026-12-09', timeLabel: null, position: 0 },
      { id: 'b', date: '2026-12-02', timeLabel: null, position: 1 },
    ];
    const sorted = sortAppAttendanceChoices(choices);
    expect(sorted.map((c) => c.position)).toEqual([1, 0]);
    expect(choices.map((c) => c.id)).toEqual(['a', 'b']);
  });
});

describe('parseAppSheetInput', () => {
  test('正しい入力は title・choices を返す（時間帯は前後の空白を除き，空なら null）', () => {
    const r = parseAppSheetInput({
      title: '  2027年1月の練習  ',
      choices: [
        { date: '2027-01-06', timeLabel: ' 18:00-19:30 ' },
        { id: C1.toUpperCase(), date: '2027-01-13', timeLabel: '   ' },
        { date: '2027-01-20' },
        { id: null, date: '2027-01-27', timeLabel: null },
      ],
    });
    expect(r).toEqual({
      ok: true,
      value: {
        title: '2027年1月の練習',
        choices: [
          { id: null, date: '2027-01-06', timeLabel: '18:00-19:30' },
          { id: C1, date: '2027-01-13', timeLabel: null },
          { id: null, date: '2027-01-20', timeLabel: null },
          { id: null, date: '2027-01-27', timeLabel: null },
        ],
      },
    });
  });

  test.each([null, undefined, 'x', 1])('オブジェクトでない %j は入力エラー', (body) => {
    expect(parseAppSheetInput(body).ok).toBe(false);
  });

  test('名前が無い・空白だけなら titleRequired', () => {
    const choices = [{ date: '2027-01-06' }];
    expect(parseAppSheetInput({ choices })).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.titleRequired });
    expect(parseAppSheetInput({ title: '   ', choices })).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.titleRequired });
    expect(parseAppSheetInput({ title: 1, choices })).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.titleRequired });
  });

  test('名前は 200 文字まで（201 文字は titleTooLong）', () => {
    const choices = [{ date: '2027-01-06' }];
    expect(parseAppSheetInput({ title: 'あ'.repeat(ATTENDANCE_TITLE_MAX_LENGTH), choices }).ok).toBe(true);
    expect(parseAppSheetInput({ title: 'あ'.repeat(ATTENDANCE_TITLE_MAX_LENGTH + 1), choices })).toEqual({
      ok: false,
      message: ATTENDANCE_MESSAGES.titleTooLong,
    });
  });

  test('候補が無い・空・配列でないなら choicesRequired', () => {
    expect(parseAppSheetInput({ title: 't' })).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.choicesRequired });
    expect(parseAppSheetInput({ title: 't', choices: [] })).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.choicesRequired });
    expect(parseAppSheetInput({ title: 't', choices: {} })).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.choicesRequired });
  });

  test('候補は 200 件まで（201 件は tooManyChoices）', () => {
    const make = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ date: '2027-01-06', timeLabel: `枠${i}` }));
    expect(parseAppSheetInput({ title: 't', choices: make(ATTENDANCE_MAX_CHOICES) }).ok).toBe(true);
    expect(parseAppSheetInput({ title: 't', choices: make(ATTENDANCE_MAX_CHOICES + 1) })).toEqual({
      ok: false,
      message: ATTENDANCE_MESSAGES.tooManyChoices,
    });
  });

  test.each([
    ['日付が無い', { timeLabel: '18:00' }],
    ['日付が実在しない', { date: '2027-02-30' }],
    ['日付の形が違う', { date: '2027/01/06' }],
    ['id が UUID でない', { id: 'abc', date: '2027-01-06' }],
    ['時間帯が文字列でない', { date: '2027-01-06', timeLabel: 1800 }],
    ['時間帯が 100 文字を超える', { date: '2027-01-06', timeLabel: 'x'.repeat(101) }],
    ['候補がオブジェクトでない', 'x'],
    ['候補が null', null],
  ])('%s なら invalidChoice', (_, choice) => {
    expect(parseAppSheetInput({ title: 't', choices: [choice] })).toEqual({
      ok: false,
      message: ATTENDANCE_MESSAGES.invalidChoice,
    });
  });

  test('時間帯はちょうど 100 文字なら受け付ける', () => {
    expect(parseAppSheetInput({ title: 't', choices: [{ date: '2027-01-06', timeLabel: 'x'.repeat(100) }] }).ok).toBe(true);
  });

  test('同じ日付・時間帯の候補が重なれば duplicateChoice（時間帯の前後の空白は区別しない）', () => {
    expect(
      parseAppSheetInput({
        title: 't',
        choices: [
          { date: '2027-01-06', timeLabel: '18:00' },
          { date: '2027-01-06', timeLabel: ' 18:00 ' },
        ],
      }),
    ).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.duplicateChoice });
    expect(
      parseAppSheetInput({ title: 't', choices: [{ date: '2027-01-06' }, { date: '2027-01-06', timeLabel: '' }] }),
    ).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.duplicateChoice });
  });

  test('同じ日付でも時間帯が違えば別の候補', () => {
    expect(
      parseAppSheetInput({
        title: 't',
        choices: [
          { date: '2027-01-06', timeLabel: '18:00' },
          { date: '2027-01-06', timeLabel: '19:30' },
          { date: '2027-01-06' },
        ],
      }).ok,
    ).toBe(true);
  });

  test('同じ候補 ID が 2 回出たら入力エラー（大文字小文字は区別しない）', () => {
    const r = parseAppSheetInput({
      title: 't',
      choices: [
        { id: C1, date: '2027-01-06' },
        { id: C1.toUpperCase(), date: '2027-01-07' },
      ],
    });
    expect(r.ok).toBe(false);
  });
});

describe('parseExpectedAppSheet（編集を始めたときの内容．Issue #415）', () => {
  const VALID = {
    title: '2027年1月の練習',
    choices: [
      { id: C1, date: '2027-01-06', timeLabel: '18:00-19:30' },
      { id: C2, date: '2027-01-13', timeLabel: null },
    ],
  };

  test('正しい形なら名前と候補（id・日付・時間帯）を返す', () => {
    expect(parseExpectedAppSheet(VALID)).toEqual(VALID);
  });

  test('保存済みの値と比べるため，名前・時間帯の空白を整えずに返す', () => {
    const value = { title: ' 練習 ', choices: [{ id: C1, date: '2027-01-06', timeLabel: ' 18:00 ' }] };
    expect(parseExpectedAppSheet(value)).toEqual(value);
  });

  test('候補の余分な項目（position・label 等）は返さない', () => {
    const choices = [{ ...VALID.choices[0], position: 3, label: 'x' }];
    expect(parseExpectedAppSheet({ title: 't', choices, extra: 1 })).toEqual({ title: 't', choices: [VALID.choices[0]] });
  });

  test('候補が空でも受け付ける（候補の無い出欠表と比べられる）', () => {
    expect(parseExpectedAppSheet({ title: 't', choices: [] })).toEqual({ title: 't', choices: [] });
  });

  test('候補は 200 件まで（201 件は受け付けない）', () => {
    const make = (n: number) => ({
      title: 't',
      choices: Array.from({ length: n }, (_, i) => ({
        id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        date: '2027-01-06',
        timeLabel: `枠${i}`,
      })),
    });
    expect(parseExpectedAppSheet(make(ATTENDANCE_MAX_CHOICES))?.choices).toHaveLength(ATTENDANCE_MAX_CHOICES);
    expect(parseExpectedAppSheet(make(ATTENDANCE_MAX_CHOICES + 1))).toBeNull();
  });

  test.each([
    ['null', null],
    ['文字列', 'x'],
    ['配列', []],
    ['名前が無い', { choices: VALID.choices }],
    ['名前が文字列でない', { ...VALID, title: 1 }],
    ['候補が無い', { title: 't' }],
    ['候補が配列でない', { title: 't', choices: {} }],
  ])('全体の形が不正（%s）なら null', (_, value) => {
    expect(parseExpectedAppSheet(value)).toBeNull();
  });

  test.each([
    ['候補が null', null],
    ['候補がオブジェクトでない', 'x'],
    ['id が無い', { date: '2027-01-06', timeLabel: null }],
    ['id が null', { id: null, date: '2027-01-06', timeLabel: null }],
    ['id が UUID でない', { id: 'abc', date: '2027-01-06', timeLabel: null }],
    ['日付が無い', { id: C1, timeLabel: null }],
    ['日付が実在しない', { id: C1, date: '2027-02-30', timeLabel: null }],
    ['時間帯が無い', { id: C1, date: '2027-01-06' }],
    ['時間帯が文字列でない', { id: C1, date: '2027-01-06', timeLabel: 1800 }],
  ])('候補の 1 件でも不正（%s）なら全体を null にする', (_, choice) => {
    expect(parseExpectedAppSheet({ title: 't', choices: [VALID.choices[0], choice] })).toBeNull();
  });
});

describe('parseAnswerInput', () => {
  test('正しい入力は名前・コメントの前後の空白を除き，候補 ID → 回答を返す', () => {
    const r = parseAnswerInput({
      name: '  山田 太郎 ',
      comment: '  遅れます ',
      answers: { [C1]: 1, [C2.toUpperCase()]: 2, [C3]: 3 },
    });
    expect(r).toEqual({
      ok: true,
      value: { name: '山田 太郎', comment: '遅れます', answers: { [C1]: 1, [C2]: 2, [C3]: 3 } },
    });
  });

  test('値 0（未回答）も受け付ける', () => {
    const r = parseAnswerInput({ name: 'a', answers: { [C1]: ATTENDANCE_ANSWER.NONE } });
    expect(r).toEqual({ ok: true, value: { name: 'a', comment: null, answers: { [C1]: 0 } } });
  });

  test('コメントは省略・null・空白だけなら null', () => {
    for (const comment of [undefined, null, '', '   ']) {
      const r = parseAnswerInput({ name: 'a', comment, answers: {} });
      expect(r).toEqual({ ok: true, value: { name: 'a', comment: null, answers: {} } });
    }
  });

  test.each([null, undefined, 'x', 1])('オブジェクトでない %j は invalidAnswers', (body) => {
    expect(parseAnswerInput(body)).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.invalidAnswers });
  });

  test('名前が無い・空白だけ・文字列でないなら nameRequired', () => {
    for (const name of [undefined, '', '   ', 1, null]) {
      expect(parseAnswerInput({ name, answers: {} })).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.nameRequired });
    }
  });

  test('名前は 100 文字まで（前後の空白を除いて数える）', () => {
    expect(parseAnswerInput({ name: ` ${'あ'.repeat(ATTENDANCE_NAME_MAX_LENGTH)} `, answers: {} }).ok).toBe(true);
    expect(parseAnswerInput({ name: 'あ'.repeat(ATTENDANCE_NAME_MAX_LENGTH + 1), answers: {} })).toEqual({
      ok: false,
      message: ATTENDANCE_MESSAGES.nameTooLong,
    });
  });

  test('コメントは 1000 文字まで', () => {
    expect(parseAnswerInput({ name: 'a', comment: 'x'.repeat(ATTENDANCE_COMMENT_MAX_LENGTH), answers: {} }).ok).toBe(true);
    expect(parseAnswerInput({ name: 'a', comment: 'x'.repeat(ATTENDANCE_COMMENT_MAX_LENGTH + 1), answers: {} })).toEqual({
      ok: false,
      message: ATTENDANCE_MESSAGES.commentTooLong,
    });
  });

  test('コメントが文字列でなければ invalidAnswers', () => {
    expect(parseAnswerInput({ name: 'a', comment: 1, answers: {} })).toEqual({
      ok: false,
      message: ATTENDANCE_MESSAGES.invalidAnswers,
    });
  });

  test.each([
    ['名前に NUL', { name: 'a\u0000b' }],
    ['名前に対になっていないサロゲート', { name: 'a\ud83d' }],
    ['コメントに NUL', { name: 'a', comment: 'x\u0000y' }],
    ['コメントに対になっていないサロゲート', { name: 'a', comment: '\ude00x' }],
  ])('DB に保存できない文字（%s）は invalidAnswers', (_, input) => {
    expect(parseAnswerInput({ ...input, answers: {} })).toEqual({
      ok: false,
      message: ATTENDANCE_MESSAGES.invalidAnswers,
    });
  });

  test('絵文字・改行・タブは受け付ける', () => {
    expect(parseAnswerInput({ name: '太郎😀', comment: '遅れます\n\t𠮷野家😀', answers: {} })).toEqual({
      ok: true,
      value: { name: '太郎😀', comment: '遅れます\n\t𠮷野家😀', answers: {} },
    });
  });

  test.each([
    ['answers が無い', undefined],
    ['answers が null', null],
    ['answers が配列', [1, 2]],
    ['answers が文字列', 'x'],
    ['候補 ID が UUID でない', { abc: 1 }],
    ['値が 4', { [C1]: 4 }],
    ['値が -1', { [C1]: -1 }],
    ['値が小数', { [C1]: 1.5 }],
    ['値が文字列', { [C1]: '1' }],
    ['値が null', { [C1]: null }],
  ])('%s なら invalidAnswers', (_, answers) => {
    expect(parseAnswerInput({ name: 'a', answers })).toEqual({ ok: false, message: ATTENDANCE_MESSAGES.invalidAnswers });
  });

  test('回答は 200 件まで（201 件は invalidAnswers）', () => {
    const make = (n: number) =>
      Object.fromEntries(
        Array.from({ length: n }, (_, i) => [`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, 1]),
      );
    expect(parseAnswerInput({ name: 'a', answers: make(ATTENDANCE_MAX_CHOICES) }).ok).toBe(true);
    expect(parseAnswerInput({ name: 'a', answers: make(ATTENDANCE_MAX_CHOICES + 1) })).toEqual({
      ok: false,
      message: ATTENDANCE_MESSAGES.invalidAnswers,
    });
  });
});

describe('answersByChoiceId', () => {
  test('position を添字にして候補 ID → 回答にし，未回答（0）は含めない', () => {
    const choices = [
      { id: C1, position: 2 },
      { id: C2, position: 0 },
      { id: C3, position: 1 },
    ];
    expect(answersByChoiceId(choices, [3, 0, 1])).toEqual({ [C1]: 1, [C2]: 3 });
  });

  test('回答の配列が短い（後から足した候補）は未回答として含めない', () => {
    const choices = [
      { id: C1, position: 0 },
      { id: C2, position: 5 },
    ];
    expect(answersByChoiceId(choices, [2])).toEqual({ [C1]: 2 });
  });

  test('候補が無ければ空', () => {
    expect(answersByChoiceId([], [1, 2])).toEqual({});
  });
});

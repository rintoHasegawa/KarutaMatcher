// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { ATTENDANCE_MAX_CHOICES, ATTENDANCE_MAX_RESPONDENTS } from '@/constants/attendance';

import { buildSheetHtml, memberJson, type FixtureChoice } from './__fixtures__/sheet-html';
import {
  ChouseisanParseError,
  extractChouseisanData,
  parseChoiceLabel,
  parseChouseisanHtml,
  resolveAnchorDate,
} from './parse';

const REF = '2026-11-25';

const DECEMBER_CHOICES: FixtureChoice[] = [
  { num: 1, choice: '12/2(水) 18:00-19:30' },
  { num: 2, choice: '12/2(水) 19:30-21:00' },
  { num: 3, choice: '12/25(金) 18:00-19:30' },
];

describe('parseChouseisanHtml', () => {
  describe('正常系', () => {
    test('イベント名・最終更新日時・候補・回答者を読み取る', () => {
      const html = buildSheetHtml({
        eventName: '12月 練習日程',
        updDatetime: '2026-12-10T12:30:00Z',
        choices: DECEMBER_CHOICES,
        members: [
          { id: 101, name: 'テスト 一郎', comment: ' 遅れます ', kouho: [1, 2, 3] },
          { id: 102, name: 'テスト 二郎', kouho: [0, 1, 1] },
        ],
      });

      const sheet = parseChouseisanHtml(html, REF);

      expect(sheet.title).toBe('12月 練習日程');
      expect(sheet.updatedAt).toBe('2026-12-10T12:30:00.000Z');
      expect(sheet.choices).toEqual([
        { position: 0, label: '12/2(水) 18:00-19:30', date: '2026-12-02', timeLabel: '18:00-19:30' },
        { position: 1, label: '12/2(水) 19:30-21:00', date: '2026-12-02', timeLabel: '19:30-21:00' },
        { position: 2, label: '12/25(金) 18:00-19:30', date: '2026-12-25', timeLabel: '18:00-19:30' },
      ]);
      expect(sheet.respondents).toEqual([
        { sourceMemberId: '101', position: 0, name: 'テスト 一郎', comment: '遅れます', answers: [1, 2, 3] },
        { sourceMemberId: '102', position: 1, name: 'テスト 二郎', comment: null, answers: [0, 1, 1] },
      ]);
    });

    test('回答の値は調整さんと同じ（1 = ○，2 = △，3 = ×，0 = 未回答）', () => {
      const html = buildSheetHtml({
        choices: [
          { num: 1, choice: '12/1(火)' },
          { num: 2, choice: '12/2(水)' },
          { num: 3, choice: '12/3(木)' },
          { num: 4, choice: '12/4(金)' },
        ],
        members: [{ id: 1, name: 'テスト', kouho: [1, 2, 3, 0] }],
      });
      expect(parseChouseisanHtml(html, REF).respondents[0].answers).toEqual([1, 2, 3, 0]);
    });

    test('回答者 ID が文字列でも読み取る', () => {
      const html = buildSheetHtml({
        choices: DECEMBER_CHOICES,
        members: [{ id: 'abc123', name: 'テスト', kouho: [1, 1, 1] }],
      });
      expect(parseChouseisanHtml(html, REF).respondents[0].sourceMemberId).toBe('abc123');
    });

    test('回答者がいない出欠表も読み取る', () => {
      const html = buildSheetHtml({ choices: DECEMBER_CHOICES, members: [] });
      const sheet = parseChouseisanHtml(html, REF);
      expect(sheet.choices).toHaveLength(3);
      expect(sheet.respondents).toEqual([]);
    });

    test('kouho が候補より短い回答者は，足りない分を未回答で埋める', () => {
      const html = buildSheetHtml({
        choices: DECEMBER_CHOICES,
        members: [
          { id: 1, name: 'テスト 一郎', kouho: [1] },
          { id: 2, name: 'テスト 二郎', kouho: [] },
        ],
      });
      const sheet = parseChouseisanHtml(html, REF);
      expect(sheet.respondents[0].answers).toEqual([1, 0, 0]);
      expect(sheet.respondents[1].answers).toEqual([0, 0, 0]);
    });

    test('日付を読めない候補は全体を失敗にせず日付不明（date: null）にする', () => {
      const html = buildSheetHtml({
        choices: [
          { num: 1, choice: '12/2(水) 18:00-19:30' },
          { num: 2, choice: '未定' },
        ],
        members: [{ id: 1, name: 'テスト', kouho: [1, 2] }],
      });
      const sheet = parseChouseisanHtml(html, REF);
      expect(sheet.choices[0].date).toBe('2026-12-02');
      expect(sheet.choices[1]).toMatchObject({ position: 1, label: '未定', date: null });
    });

    test('年をまたぐ候補は翌年の日付にする（基準: 登録日）', () => {
      const html = buildSheetHtml({
        eventName: '練習日程',
        choices: [
          { num: 1, choice: '12/25(金) 18:00-19:30' },
          { num: 2, choice: '1/6(水) 18:00-19:30' },
        ],
        members: [],
      });
      const sheet = parseChouseisanHtml(html, '2026-12-17');
      expect(sheet.choices.map((c) => c.date)).toEqual(['2026-12-25', '2027-01-06']);
    });

    test('イベント名の年・月を登録日より優先して年を決める', () => {
      const html = buildSheetHtml({
        eventName: '2027年1月 練習日程',
        choices: [{ num: 1, choice: '1/6(水) 18:00-19:30' }],
        members: [],
      });
      // 登録日（半年前）に最も近い 1/6 は 2026-01-06 だが，イベント名が 2027 年 1 月を示す
      expect(parseChouseisanHtml(html, '2026-06-01').choices[0].date).toBe('2027-01-06');
    });

    test('イベント名が「2026年度 1月」なら，候補は曜日の有無によらず 2027 年 1 月の日付にする', () => {
      const html = buildSheetHtml({
        eventName: '2026年度 1月練習',
        choices: [
          { num: 1, choice: '1/20' },
          { num: 2, choice: '1/20(水) 18:00-19:30' },
        ],
        members: [],
      });
      expect(parseChouseisanHtml(html, '2026-12-10').choices.map((c) => c.date)).toEqual(['2027-01-20', '2027-01-20']);
    });

    test('最終更新日時が無い・読めないときは null', () => {
      const html = buildSheetHtml({ updDatetime: 'not a date', choices: DECEMBER_CHOICES, members: [] });
      expect(parseChouseisanHtml(html, REF).updatedAt).toBeNull();
    });

    test('トップレベルに choices が無ければ event.choices を使う', () => {
      const choicesJson = JSON.stringify([
        { num: 1, choice: '12/2(水) 18:00-19:30', fixed: 0 },
        { num: 2, choice: '12/9(水) 18:00-19:30', fixed: 0 },
      ]);
      const html = buildSheetHtml({
        dataOverride: `{
          "event": {"id": 1, "name": "練習", "upd_datetime": "2026-12-01 10:00:00", "choices": ${choicesJson},
            "members": [${memberJson({ id: 7, name: 'テスト', kouho: [1, 3] }, 1)}]},
          "added_member": null,
        }`,
      });
      const sheet = parseChouseisanHtml(html, REF);
      expect(sheet.choices.map((c) => c.date)).toEqual(['2026-12-02', '2026-12-09']);
      expect(sheet.respondents[0].answers).toEqual([1, 3]);
    });
  });

  describe('上限を超える文字列の切り詰め', () => {
    // DB は対になっていないサロゲートを含む値を保存できず，1 か所でもあると取り込み全体が失敗する
    test('上限の境目に絵文字があっても，絵文字の途中で切らない', () => {
      const html = buildSheetHtml({
        eventName: `${'題'.repeat(199)}😀`,
        choices: [
          { num: 1, choice: `${'候'.repeat(199)}😀` },
          { num: 2, choice: `12/2(水) ${'時'.repeat(99)}😀` },
        ],
        members: [{ id: 1, name: `${'名'.repeat(99)}😀`, comment: `${'文'.repeat(999)}😀`, kouho: [1, 1] }],
      });

      const sheet = parseChouseisanHtml(html, REF);

      expect(sheet.title).toBe('題'.repeat(199));
      expect(sheet.choices[0].label).toBe('候'.repeat(199));
      expect(sheet.choices[1].timeLabel).toBe('時'.repeat(99));
      expect(sheet.respondents[0].name).toBe('名'.repeat(99));
      expect(sheet.respondents[0].comment).toBe('文'.repeat(999));
    });
  });

  describe('ページの癖への耐性', () => {
    test('キーの後ろの空白（"choices" :）とトップレベル末尾のカンマがあっても読める', () => {
      const html = buildSheetHtml({
        dataOverride: `{ "event"   :   {"id": 1, "name": "練習", "members": [${memberJson({ id: 1, name: 'テスト', kouho: [2] }, 1)}]} ,
          "choices" : [ {"num": 1, "choice": "12/2(水) 18:00-19:30", "fixed": 0} ] ,
        }`,
      });
      const sheet = parseChouseisanHtml(html, REF);
      expect(sheet.title).toBe('練習');
      expect(sheet.choices[0].date).toBe('2026-12-02');
      expect(sheet.respondents[0].answers).toEqual([2]);
    });

    test('文字列の中の } , { ] や \\uXXXX・エスケープした引用符に惑わされない', () => {
      const base = buildSheetHtml({
        choices: [{ num: 1, choice: '12/2(水) 18:00-19:30' }],
        members: [
          { id: 1, name: '__NAME__', comment: '} , { ] "added_member": 1, ', kouho: [1] },
          { id: 2, name: 'テスト 二郎', kouho: [3] },
        ],
      });
      // 名前を \uXXXX とエスケープした引用符で書く（「試験 "A"」）
      const html = base.replace('"__NAME__"', '"\\u8a66\\u9a13 \\"A\\""');

      const sheet = parseChouseisanHtml(html, REF);

      expect(sheet.respondents.map((r) => r.name)).toEqual(['試験 "A"', 'テスト 二郎']);
      expect(sheet.respondents[0].comment).toBe('} , { ] "added_member": 1,');
      expect(sheet.respondents[1].answers).toEqual([3]);
    });

    test('window.Chouseisan より前・後ろにある別のオブジェクトを読まない', () => {
      const html = buildSheetHtml({
        eventName: '本物の出欠表',
        choices: DECEMBER_CHOICES,
        members: [],
      });
      expect(parseChouseisanHtml(html, REF).title).toBe('本物の出欠表');
    });

    test('使わないキーの値が JSON でなくても，必要なキーが読めれば読み取る', () => {
      const html = buildSheetHtml({
        dataOverride: `{
          "render": function () { return { a: [1, 2] }; },
          "event": {"id": 1, "name": "練習", "members": []},
          "choices" : [{"num": 1, "choice": "12/2(水)", "fixed": 0}],
        }`,
      });
      const sheet = parseChouseisanHtml(html, REF);
      expect(sheet.title).toBe('練習');
      expect(sheet.choices).toHaveLength(1);
    });
  });

  describe('ページの形が想定と違うときは ChouseisanParseError', () => {
    const member = memberJson({ id: 1, name: 'テスト', kouho: [1] }, 1);
    const choice = '[{"num": 1, "choice": "12/2(水) 18:00-19:30", "fixed": 0}]';

    test.each([
      ['window.Chouseisan が無い', '<html><body>メンテナンス中</body></html>'],
      ['空の HTML', ''],
    ])('%s', (_label, html) => {
      expect(() => parseChouseisanHtml(html, REF)).toThrow(ChouseisanParseError);
    });

    test.each([
      ['event が無い', `{ "choices" : ${choice}, }`],
      [
        'キーに JSON として不正なエスケープがある',
        `{ "\\x61": 1, "event": {"id": 1, "name": "練習", "members": []}, "choices" : ${choice}, }`,
      ],
      [
        'キーに生の改行がある',
        `{ "a\nb": 1, "event": {"id": 1, "name": "練習", "members": []}, "choices" : ${choice}, }`,
      ],
      ['event がオブジェクトでない', `{ "event": "x", "choices" : ${choice}, }`],
      ['choices がどこにも無い', `{ "event": {"id": 1, "name": "練習", "members": [${member}]}, }`],
      ['choices が配列でない', `{ "event": {"id": 1, "name": "練習", "members": []}, "choices" : {}, }`],
      ['候補の文字列が無い', `{ "event": {"id": 1, "name": "練習", "members": []}, "choices" : [{"num": 1}], }`],
      ['候補がオブジェクトでない', `{ "event": {"id": 1, "name": "練習", "members": []}, "choices" : ["12/2"], }`],
      ['members が無い', `{ "event": {"id": 1, "name": "練習"}, "choices" : ${choice}, }`],
      ['members が配列でない', `{ "event": {"id": 1, "name": "練習", "members": {}}, "choices" : ${choice}, }`],
      [
        '回答者がオブジェクトでない',
        `{ "event": {"id": 1, "name": "練習", "members": ["x"]}, "choices" : ${choice}, }`,
      ],
      [
        '回答者の名前が文字列でない',
        `{ "event": {"id": 1, "name": "練習", "members": [{"id": 1, "name": 5, "kouho": [1]}]}, "choices" : ${choice}, }`,
      ],
      [
        '回答者 ID が無い',
        `{ "event": {"id": 1, "name": "練習", "members": [{"name": "テスト", "kouho": [1]}]}, "choices" : ${choice}, }`,
      ],
      [
        'kouho が配列でない',
        `{ "event": {"id": 1, "name": "練習", "members": [{"id": 1, "name": "テスト", "kouho": "1"}]}, "choices" : ${choice}, }`,
      ],
      [
        'kouho が候補より長い',
        `{ "event": {"id": 1, "name": "練習", "members": [{"id": 1, "name": "テスト", "kouho": [1, 2]}]}, "choices" : ${choice}, }`,
      ],
      [
        'kouho に想定外の値（4）',
        `{ "event": {"id": 1, "name": "練習", "members": [{"id": 1, "name": "テスト", "kouho": [4]}]}, "choices" : ${choice}, }`,
      ],
      [
        'kouho に想定外の値（文字列）',
        `{ "event": {"id": 1, "name": "練習", "members": [{"id": 1, "name": "テスト", "kouho": ["1"]}]}, "choices" : ${choice}, }`,
      ],
      [
        '同じ回答者 ID が 2 つ',
        `{ "event": {"id": 1, "name": "練習", "members": [${member}, ${member}]}, "choices" : ${choice}, }`,
      ],
      ['閉じていないオブジェクト', `{ "event": {"id": 1, "name": "練習", "members": [`],
      ['閉じていない文字列', `{ "event": {"id": 1, "name": "練`],
    ])('%s', (_label, data) => {
      expect(() => parseChouseisanHtml(buildSheetHtml({ dataOverride: data }), REF)).toThrow(ChouseisanParseError);
    });

    test(`候補が ${ATTENDANCE_MAX_CHOICES} 件を超えるページは失敗にする`, () => {
      const choices = Array.from({ length: ATTENDANCE_MAX_CHOICES + 1 }, (_, i) => ({
        num: i + 1,
        choice: '12/2(水)',
      }));
      expect(() => parseChouseisanHtml(buildSheetHtml({ choices, members: [] }), REF)).toThrow(
        ChouseisanParseError,
      );
    });

    test(`候補がちょうど ${ATTENDANCE_MAX_CHOICES} 件なら読み取る`, () => {
      const choices = Array.from({ length: ATTENDANCE_MAX_CHOICES }, (_, i) => ({ num: i + 1, choice: '12/2(水)' }));
      expect(parseChouseisanHtml(buildSheetHtml({ choices, members: [] }), REF).choices).toHaveLength(
        ATTENDANCE_MAX_CHOICES,
      );
    });

    test(`回答者が ${ATTENDANCE_MAX_RESPONDENTS} 人を超えるページは失敗にする`, () => {
      const members = Array.from({ length: ATTENDANCE_MAX_RESPONDENTS + 1 }, (_, i) => ({
        id: i + 1,
        name: `テスト${i}`,
        kouho: [1],
      }));
      expect(() =>
        parseChouseisanHtml(buildSheetHtml({ choices: [{ num: 1, choice: '12/2(水)' }], members }), REF),
      ).toThrow(ChouseisanParseError);
    });

    test(`回答者がちょうど ${ATTENDANCE_MAX_RESPONDENTS} 人なら読み取る`, () => {
      const members = Array.from({ length: ATTENDANCE_MAX_RESPONDENTS }, (_, i) => ({
        id: i + 1,
        name: `テスト${i}`,
        kouho: [1],
      }));
      const sheet = parseChouseisanHtml(buildSheetHtml({ choices: [{ num: 1, choice: '12/2(水)' }], members }), REF);
      expect(sheet.respondents).toHaveLength(ATTENDANCE_MAX_RESPONDENTS);
    });
  });
});

describe('extractChouseisanData', () => {
  test('トップレベルのキーごとに値を取り出す（末尾のカンマ・キー後の空白があっても）', () => {
    const html = '<script>window.Chouseisan = { "a": {"x": "}"}, "b" : [1, [2]], "c":null, };</script>';
    expect(extractChouseisanData(html)).toEqual({ a: { x: '}' }, b: [1, [2]], c: null });
  });

  test('window.Chouseisan が無ければ ChouseisanParseError', () => {
    expect(() => extractChouseisanData('<script>window.Other = {};</script>')).toThrow(ChouseisanParseError);
  });
});

describe('parseChoiceLabel', () => {
  test('「月/日(曜) 時間帯」から日付と時間帯を読み取る', () => {
    expect(parseChoiceLabel('12/2(水) 18:00-19:30', '2026-12-15')).toEqual({
      date: '2026-12-02',
      timeLabel: '18:00-19:30',
    });
  });

  test('時間帯が無ければ timeLabel は null', () => {
    expect(parseChoiceLabel('12/2(水)', '2026-12-15')).toEqual({ date: '2026-12-02', timeLabel: null });
  });

  test('「12月2日 夜」の形も読む', () => {
    expect(parseChoiceLabel('12月2日 夜', '2026-12-15')).toEqual({ date: '2026-12-02', timeLabel: '夜' });
  });

  test('年が書かれていればその年にする（「2027/1/6（水）」）', () => {
    expect(parseChoiceLabel('2027/1/6（水）', '2026-06-01').date).toBe('2027-01-06');
  });

  test('全角の数字・記号も読む（NFKC）', () => {
    expect(parseChoiceLabel('１２／２（水）　１８：００－１９：３０', '2026-12-15').date).toBe('2026-12-02');
  });

  test('年またぎ: 基準日 2026-12-17 で 1/6(水) は 2027-01-06', () => {
    expect(parseChoiceLabel('1/6(水) 18:00-19:30', '2026-12-17').date).toBe('2027-01-06');
  });

  test('年またぎ: 基準日 2027-01-10 で 12/25(金) は 2026-12-25（前年）', () => {
    expect(parseChoiceLabel('12/25(金)', '2027-01-10').date).toBe('2026-12-25');
  });

  test('曜日が書かれていなければ基準日に最も近い年にする', () => {
    expect(parseChoiceLabel('2/3', '2026-07-01').date).toBe('2026-02-03');
  });

  test('曜日が書かれていれば，より遠くても曜日の合う年を優先する', () => {
    // 2026-02-03 は火曜，2027-02-03 は水曜
    expect(parseChoiceLabel('2/3(水)', '2026-07-01').date).toBe('2027-02-03');
  });

  test('うるう日は，基準日に近いうるう年にする', () => {
    expect(parseChoiceLabel('2/29', '2027-12-17').date).toBe('2028-02-29');
  });

  test('存在しない日付（2/30）は日付不明', () => {
    expect(parseChoiceLabel('2/30(月) 18:00', '2026-12-17').date).toBeNull();
  });

  test('存在しない月（13/1）は日付不明', () => {
    expect(parseChoiceLabel('13/1', '2026-12-17').date).toBeNull();
  });

  test('曜日の合う年が基準日から 1 年以上離れるときは日付不明', () => {
    // 12/2 が木曜なのは 3 年のうち 2027 年だけで，基準日から 1 年以上離れる
    expect(parseChoiceLabel('12/2(木)', '2026-07-01').date).toBeNull();
  });

  test('日付で始まらない候補は日付不明', () => {
    expect(parseChoiceLabel('未定', '2026-12-17').date).toBeNull();
    expect(parseChoiceLabel('夜 12/2', '2026-12-17').date).toBeNull();
  });
});

describe('resolveAnchorDate', () => {
  const monthOf = (date: string) => date.slice(0, 7);

  test('イベント名に年と月があればその年月を基準にする', () => {
    expect(monthOf(resolveAnchorDate('2026年12月 練習日程', '2026-11-20'))).toBe('2026-12');
  });

  test('イベント名の年と月は全角でも読む', () => {
    expect(monthOf(resolveAnchorDate('２０２７年１月 練習', '2026-06-01'))).toBe('2027-01');
  });

  test('イベント名に月だけあれば，登録日に最も近いその月を基準にする（12 月登録の「1月」は翌年）', () => {
    expect(monthOf(resolveAnchorDate('1月 練習日程', '2026-12-17'))).toBe('2027-01');
    expect(monthOf(resolveAnchorDate('12月 練習日程', '2026-11-25'))).toBe('2026-12');
    expect(monthOf(resolveAnchorDate('12月 練習日程', '2027-01-05'))).toBe('2026-12');
  });

  test('イベント名に年だけあればその年を基準にする', () => {
    expect(resolveAnchorDate('2027年 練習日程', '2026-06-01').slice(0, 4)).toBe('2027');
  });

  test('「2026年度 1月」は年度（4 月始まり）の中の 1 月＝翌年の 1 月を基準にする', () => {
    expect(monthOf(resolveAnchorDate('2026年度 1月練習', '2026-12-10'))).toBe('2027-01');
    expect(monthOf(resolveAnchorDate('２０２６年度３月 練習', '2026-12-10'))).toBe('2027-03');
  });

  test('「2026年度」の 4〜12 月はその年のまま', () => {
    expect(monthOf(resolveAnchorDate('2026年度 4月練習', '2026-12-10'))).toBe('2026-04');
    expect(monthOf(resolveAnchorDate('2026年度 12月練習', '2026-12-10'))).toBe('2026-12');
  });

  test.each([
    ['2026年度 練習日程', '4/1', '2026-04-01'],
    ['2026年度 練習日程', '1/20', '2027-01-20'],
    ['2026年度 練習日程', '1/20(水)', '2027-01-20'],
    ['2026年度 練習日程', '3/31', '2027-03-31'],
    // うるう日を含む年度
    ['2027年度 練習日程', '4/1', '2027-04-01'],
    ['2027年度 練習日程', '2/29', '2028-02-29'],
    ['2027年度 練習日程', '3/31', '2028-03-31'],
    // 曜日があれば年度の外でも曜日の合う年にする
    ['2026年度 新歓練習', '3/28(土)', '2026-03-28'],
  ])('月の無い「%s」の %s は年度の中の日付（%s）にする', (title, label, expected) => {
    expect(parseChoiceLabel(label, resolveAnchorDate(title, '2026-12-10')).date).toBe(expected);
  });

  test.each([
    // 年度全体
    ['2026年度 4月〜3月 練習', '4/1', '2026-04-01'],
    ['2026年度 4月〜3月 練習', '1/10', '2027-01-10'],
    ['2026年度 4月〜3月 練習', '3/31', '2027-03-31'],
    ['２０２６年度（４～３月）練習', '1/10', '2027-01-10'],
    ['2026年度 4月1日から翌年3月31日 練習', '1/10', '2027-01-10'],
    // 年をまたぐ一部の月
    ['2026年度 5月-2月 練習', '5/1', '2026-05-01'],
    ['2026年度 5月-2月 練習', '2/28', '2027-02-28'],
    // 年をまたがない範囲．範囲の少し外の日付も近い年のままにする
    ['2026年度 4月〜5月 練習', '5/31', '2026-05-31'],
    ['2026年度 4月〜5月 練習', '3/28', '2026-03-28'],
    ['2026年度 1〜3月 練習', '1/10', '2027-01-10'],
    // 曜日があれば，範囲の外でも曜日の合う年にする
    ['2026年度 4月〜3月 練習', '3/28(土)', '2026-03-28'],
  ])('年度と月の範囲がある「%s」の %s は %s にする', (title, label, expected) => {
    expect(parseChoiceLabel(label, resolveAnchorDate(title, '2026-12-10')).date).toBe(expected);
  });

  test.each([
    ['年度の中で前後が逆の範囲', '2026年度 1月〜4月 練習', '2027-01'],
    ['存在しない月を含む範囲', '2026年度 4月〜13月 練習', '2026-04'],
    ['範囲より前に別の月がある', '2026年度 5月練習（4月〜3月の会費）', '2026-05'],
  ])('%sは範囲とみなさず，最初の月を基準にする', (_label, title, expected) => {
    expect(monthOf(resolveAnchorDate(title, '2026-12-10'))).toBe(expected);
  });

  test('年度でない「2026年」だけのときは年の中ほどを基準にする', () => {
    expect(resolveAnchorDate('2026年 練習日程', '2026-12-10')).toBe('2026-07-15');
  });

  test('年度と年の両方があれば年を優先する', () => {
    expect(monthOf(resolveAnchorDate('2025年度 2026年1月練習', '2025-12-10'))).toBe('2026-01');
    expect(monthOf(resolveAnchorDate('2026年4月練習（2025年度の振替）', '2026-03-10'))).toBe('2026-04');
  });

  test('イベント名に年も月も無ければ登録日を基準にする', () => {
    expect(resolveAnchorDate('練習日程', '2026-12-17')).toBe('2026-12-17');
  });
});

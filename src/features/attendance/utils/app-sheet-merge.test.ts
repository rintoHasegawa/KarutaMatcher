// @vitest-environment node
import { describe, expect, test } from 'vitest';

import type { AppSheetSnapshot } from '@/utils/attendance-choice';

import {
  describeAppSheetChanges,
  mergeAppSheetDraft,
  toDraftRow,
  type AppSheetChanges,
  type AppSheetDraft,
} from './app-sheet-merge';

/**
 * 仕様（SPEC_01「アプリの出欠表」の「出欠表を編集」の同時編集 / Issue #415）:
 * - 足された候補は（最後に）加え，消された候補は外す
 * - 変えられた日付・時間帯・名前は欄ごとに，自分が変えていなければ今の値にし，自分も変えていれば自分の入力を残す
 * - 自分が消した候補は消したままにする
 * - 自分が足した候補と同じ日付・時間帯の候補がほかの人の変更でできたら 1 つにまとめる
 * - 知らせは候補の種類ごとに 3 件まで．残りは件数
 */

type Choice = AppSheetSnapshot['choices'][number];

const A: Choice = { id: 'a', date: '2027-01-06', timeLabel: '夜' };
const B: Choice = { id: 'b', date: '2027-01-13', timeLabel: null };
const C: Choice = { id: 'c', date: '2027-01-20', timeLabel: '夜' };

const snapshot = (choices: Choice[], title = '1月の練習'): AppSheetSnapshot => ({ title, choices });
const BASE = snapshot([A, B]);

/** 編集を開いた直後の入力 */
const opened = (base: AppSheetSnapshot = BASE): AppSheetDraft => ({
  title: base.title,
  rows: base.choices.map(toDraftRow),
});

/** 1 つの候補の欄を変えた入力 */
function edited(id: string, patch: { date?: string; timeLabel?: string }): AppSheetDraft {
  const draft = opened();
  return { ...draft, rows: draft.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) };
}

function withNewRow(date: string, timeLabel: string): AppSheetDraft {
  const draft = opened();
  return { ...draft, rows: [...draft.rows, { key: 'mine', id: null, date, timeLabel }] };
}

const slots = (draft: AppSheetDraft) => draft.rows.map((r) => [r.id, r.date, r.timeLabel]);

const SLOT_A = ['a', '2027-01-06', '夜'];
const SLOT_B = ['b', '2027-01-13', ''];
const SLOT_C = ['c', '2027-01-20', '夜'];

describe('mergeAppSheetDraft', () => {
  describe('追加・削除', () => {
    test('足された候補は，並び順によらず最後に加える', () => {
      const { draft, changes } = mergeAppSheetDraft(BASE, withNewRow('2027-01-27', ''), snapshot([C, A, B]));

      expect(slots(draft)).toEqual([SLOT_A, SLOT_B, [null, '2027-01-27', ''], SLOT_C]);
      expect(changes).toEqual({ added: ['1/20(水) 夜'], removed: [], changed: [], title: null, keptMine: false });
    });

    test('消された候補は，自分が変えていても外す', () => {
      const { draft, changes } = mergeAppSheetDraft(BASE, edited('b', { timeLabel: '午前' }), snapshot([A]));

      expect(slots(draft)).toEqual([SLOT_A]);
      expect(changes.removed).toEqual(['1/13(水)']);
    });

    test('自分が消した候補は，ほかの人が変えていなければ消したままで，知らせにも出さない', () => {
      const mine = { ...opened(), rows: [toDraftRow(A)] };
      const { draft, changes } = mergeAppSheetDraft(BASE, mine, snapshot([A, B, C]));

      expect(slots(draft)).toEqual([SLOT_A, SLOT_C]);
      expect(changes).toMatchObject({ removed: [], changed: [], keptMine: false });
    });

    test('自分が消した候補は，ほかの人が日時を変えていても消したままにする', () => {
      const mine = { ...opened(), rows: [toDraftRow(A)] };
      const { draft, changes } = mergeAppSheetDraft(BASE, mine, snapshot([A, { ...B, date: '2027-01-14' }]));

      expect(slots(draft)).toEqual([SLOT_A]);
      expect(changes.changed).toEqual([{ before: '1/13(水)', after: '1/14(木)' }]);
      expect(changes.keptMine).toBe(true);
    });
  });

  describe('日付・時間帯', () => {
    test('自分が変えていなければ今の値にする', () => {
      const { draft, changes } = mergeAppSheetDraft(
        BASE,
        opened(),
        snapshot([{ ...A, date: '2027-01-07', timeLabel: null }, B]),
      );

      expect(slots(draft)).toEqual([['a', '2027-01-07', ''], SLOT_B]);
      expect(changes.changed).toEqual([{ before: '1/6(水) 夜', after: '1/7(木)' }]);
      expect(changes.keptMine).toBe(false);
    });

    test('日付と時間帯は別々に突き合わせる（自分が時間帯，ほかの人が日付を変えたら両方生かす）', () => {
      const { draft, changes } = mergeAppSheetDraft(
        BASE,
        edited('a', { timeLabel: '午前' }),
        snapshot([{ ...A, date: '2027-01-07' }, B]),
      );

      expect(slots(draft)[0]).toEqual(['a', '2027-01-07', '午前']);
      expect(changes.keptMine).toBe(false);
    });

    test('自分が日付，ほかの人が時間帯を変えたときも両方生かす', () => {
      const { draft } = mergeAppSheetDraft(
        BASE,
        edited('a', { date: '2027-01-08' }),
        snapshot([{ ...A, timeLabel: '午後' }, B]),
      );

      expect(slots(draft)[0]).toEqual(['a', '2027-01-08', '午後']);
    });

    test.each([
      ['日付', { date: '2027-01-08' }, { date: '2027-01-07' }, ['a', '2027-01-08', '夜']],
      ['時間帯', { timeLabel: '午前' }, { timeLabel: '午後' }, ['a', '2027-01-06', '午前']],
    ])('2 人が同じ欄（%s）を変えたら自分の入力を残す', (_name, mine, theirs, expected) => {
      const { draft, changes } = mergeAppSheetDraft(BASE, edited('a', mine), snapshot([{ ...A, ...theirs }, B]));

      expect(slots(draft)[0]).toEqual(expected);
      expect(changes.keptMine).toBe(true);
    });

    test('2 人が同じ値に変えたら，自分の入力を残したとは知らせない', () => {
      const { draft, changes } = mergeAppSheetDraft(
        BASE,
        edited('a', { timeLabel: '午後' }),
        snapshot([{ ...A, timeLabel: '午後' }, B]),
      );

      expect(slots(draft)[0]).toEqual(['a', '2027-01-06', '午後']);
      expect(changes.keptMine).toBe(false);
    });

    test('自分だけが変えた候補はそのまま残し，知らせに出さない', () => {
      const { draft, changes } = mergeAppSheetDraft(BASE, edited('a', { timeLabel: '午前' }), snapshot([A, B, C]));

      expect(slots(draft)[0]).toEqual(['a', '2027-01-06', '午前']);
      expect(changes).toMatchObject({ changed: [], keptMine: false });
    });
  });

  describe('名前', () => {
    test('自分が変えていなければ今の名前にする', () => {
      const { draft, changes } = mergeAppSheetDraft(BASE, opened(), snapshot([A, B], '新年の練習'));

      expect(draft.title).toBe('新年の練習');
      expect(changes).toMatchObject({ title: '新年の練習', keptMine: false });
    });

    test('自分も変えていれば自分の名前を残し，ほかの人の名前も知らせる', () => {
      const mine = { ...opened(), title: '自分の名前' };
      const { draft, changes } = mergeAppSheetDraft(BASE, mine, snapshot([A, B], '新年の練習'));

      expect(draft.title).toBe('自分の名前');
      expect(changes).toMatchObject({ title: '新年の練習', keptMine: true });
    });

    test('自分だけが変えた名前は残し，知らせに出さない', () => {
      const mine = { ...opened(), title: '自分の名前' };
      const { draft, changes } = mergeAppSheetDraft(BASE, mine, snapshot([A, B, C]));

      expect(draft.title).toBe('自分の名前');
      expect(changes).toMatchObject({ title: null, keptMine: false });
    });
  });

  describe('自分が足した候補との重なり', () => {
    test('ほかの人が同じ日付・時間帯の候補を足していたら 1 つにまとめる（前後の空白は無視）', () => {
      const { draft } = mergeAppSheetDraft(BASE, withNewRow('2027-01-20', ' 夜 '), snapshot([A, B, C]));

      expect(slots(draft)).toEqual([SLOT_A, SLOT_B, SLOT_C]);
    });

    test('ほかの人が候補を同じ日付・時間帯に変えていたら 1 つにまとめる', () => {
      const { draft } = mergeAppSheetDraft(
        BASE,
        withNewRow('2027-01-20', '夜'),
        snapshot([A, { ...B, date: '2027-01-20', timeLabel: '夜' }]),
      );

      expect(slots(draft)).toEqual([SLOT_A, ['b', '2027-01-20', '夜']]);
    });

    test('時間帯が違えばまとめない', () => {
      const { draft } = mergeAppSheetDraft(BASE, withNewRow('2027-01-20', '午前'), snapshot([A, B, C]));

      expect(slots(draft)).toEqual([SLOT_A, SLOT_B, [null, '2027-01-20', '午前'], SLOT_C]);
    });

    test('自分が消した候補がその日時に変えられていても，自分が足した候補は残す', () => {
      const mine = withNewRow('2027-01-20', '夜');
      const { draft } = mergeAppSheetDraft(
        BASE,
        { ...mine, rows: mine.rows.filter((r) => r.id !== 'b') },
        snapshot([A, { ...B, date: '2027-01-20', timeLabel: '夜' }]),
      );

      expect(slots(draft)).toEqual([SLOT_A, [null, '2027-01-20', '夜']]);
    });
  });

  test('渡された内容を書き換えない', () => {
    const mine = opened();
    mergeAppSheetDraft(BASE, mine, snapshot([{ ...A, date: '2027-01-07' }, C], '新年の練習'));

    expect(mine).toEqual(opened());
    expect(BASE).toEqual(snapshot([A, B]));
  });
});

describe('describeAppSheetChanges', () => {
  const NONE: AppSheetChanges = { added: [], removed: [], changed: [], title: null, keptMine: false };
  const LEAD = 'ほかの人が先に変更していたため、保存しませんでした';
  const TAIL = '内容を確かめて、もう一度保存を押してください';

  test('変わったものだけを，保存しなかったことと次にすることの間に出す', () => {
    expect(describeAppSheetChanges({ ...NONE, added: ['1/20(水) 夜'] })).toBe(
      `${LEAD}。候補「1/20(水) 夜」が追加されています。${TAIL}`,
    );
  });

  test('追加・削除・変更・名前・自分の入力を残したことをすべて出す', () => {
    const text = describeAppSheetChanges({
      added: ['1/20(水)', '1/27(水)'],
      removed: ['1/13(水)'],
      changed: [{ before: '1/6(水) 夜', after: '1/7(木) 夜' }],
      title: '新年の練習',
      keptMine: true,
    });

    expect(text).toContain('候補「1/20(水)」、「1/27(水)」が追加されています');
    expect(text).toContain('候補「1/13(水)」が削除されています');
    expect(text).toContain('「1/6(水) 夜」→「1/7(木) 夜」');
    expect(text).toContain('名前が「新年の練習」に変更されています');
    expect(text).toContain('あなたの入力のままにしています');
  });

  test('3 件ちょうどなら全部並べ，「ほか」を出さない', () => {
    const text = describeAppSheetChanges({ ...NONE, added: ['候補1', '候補2', '候補3'] });

    expect(text).toContain('「候補1」、「候補2」、「候補3」が追加');
    expect(text).not.toMatch(/ほか \d+ 件/);
  });

  test('追加・削除・変更はそれぞれ 3 件まで並べ，残りは「ほか N 件」にする', () => {
    const text = describeAppSheetChanges({
      ...NONE,
      added: ['足1', '足2', '足3', '足4'],
      removed: ['消1', '消2', '消3', '消4', '消5'],
      changed: [1, 2, 3, 4, 5, 6].map((n) => ({ before: `前${n}`, after: `後${n}` })),
    });

    expect(text).toContain('「足1」、「足2」、「足3」ほか 1 件が追加');
    expect(text).toContain('「消1」、「消2」、「消3」ほか 2 件が削除');
    expect(text).toContain('「前1」→「後1」、「前2」→「後2」、「前3」→「後3」ほか 3 件');
    expect(text).not.toMatch(/足4|消4|前4|後4/);
  });
});

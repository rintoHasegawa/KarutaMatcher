import '@testing-library/jest-dom/vitest';
import '@personal/instrumentation-client';

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { NavigationProvider } from '@personal/contexts/navigation-context';
import { RecordsProvider } from '@personal/contexts/records-context';
import { ScreenStateProvider } from '@personal/contexts/screen-state-context';
import { writeStoredFilter } from '@personal/lib/filter-storage';
import type { MatchRecord, Opponent, PersonalRecords } from '@personal/types/records';

import { AppShell } from './AppShell';

vi.mock('next/navigation', () => ({ usePathname: () => window.location.pathname }));

const CLUB_A = { id: 'a', name: 'A会', playerName: '自分A' };
const CLUB_B = { id: 'b', name: 'B会', playerName: '自分B' };

const createOpponent = (id: string, name: string, kana: string, clubId = 'a'): Opponent => ({
  id,
  clubId,
  name,
  kana,
  deleted: false,
});
const SATO = createOpponent('sato', '佐藤', 'さとう');
const TANAKA = createOpponent('tanaka', '田中', 'たなか');
const SUZUKI = createOpponent('suzuki', '鈴木', 'すずき');

const createMatchRecord = (id: string, overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  id,
  clubId: 'a',
  date: '2026-04-05',
  matchNo: 1,
  result: 'win',
  cardDiff: 5,
  myRank: 'C',
  opponentId: SATO.id,
  opponentRank: 'C',
  teamMatchLabel: null,
  note: '',
  ...overrides,
});

const createRecords = (overrides: Partial<PersonalRecords> = {}): PersonalRecords => ({
  userId: 'user-1',
  today: '2026-04-10',
  clubs: [CLUB_A],
  unlinkedClubNames: [],
  opponents: [SATO, TANAKA, SUZUKI],
  matches: [],
  rests: [],
  ...overrides,
});

/** 佐藤に 2 勝，田中に 1 敗，鈴木とは未記録．備考と休みもある */
const createPlayedRecords = (overrides: Partial<PersonalRecords> = {}) =>
  createRecords({
    matches: [
      createMatchRecord('m4', { date: '2026-04-06', note: '調子が良い' }),
      createMatchRecord('m3', {
        matchNo: 3,
        opponentId: 'suzuki',
        result: 'unrecorded',
        cardDiff: null,
      }),
      createMatchRecord('m2', { matchNo: 2, opponentId: 'tanaka', result: 'loss' }),
      createMatchRecord('m1', { matchNo: 1 }),
    ],
    rests: [{ id: 'r1', clubId: 'a', date: '2026-04-07', matchNo: 1 }],
    ...overrides,
  });

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  writeStoredFilter(null);
  window.history.replaceState(null, '', '/');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('scrollY', 0);
  vi.stubGlobal(
    'scrollTo',
    vi.fn((_x: number, y: number) => vi.stubGlobal('scrollY', y)),
  );
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function openApp(records: PersonalRecords, path = '/') {
  window.history.replaceState(null, '', path);
  render(
    <RecordsProvider initialRecords={records}>
      <NavigationProvider>
        <ScreenStateProvider>
          <AppShell />
        </ScreenStateProvider>
      </NavigationProvider>
    </RecordsProvider>,
  );
}

const main = () => screen.getByRole('main');
const nav = () => screen.getByRole('navigation', { name: 'メインナビゲーション' });
const goTo = (label: string) => userEvent.click(within(nav()).getByRole('link', { name: label }));
const click = (name: string | RegExp) =>
  userEvent.click(within(main()).getByRole('button', { name }));
const select = (label: string, option: string) =>
  userEvent.selectOptions(screen.getByRole('combobox', { name: label }), option);
/** 項目名の横に出ている数字 */
const stat = (label: string) =>
  screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
/** 相手の一覧の名前（表示順） */
const opponentNames = () =>
  within(main())
    .getAllByRole('link')
    .map((link) => /佐藤|田中|鈴木/.exec(link.textContent ?? '')?.[0]);

describe('画面の切り替え', () => {
  test('ナビゲーションから 5 つの画面を，通信せずに開ける', async () => {
    openApp(createPlayedRecords());
    for (const [label, path, heading] of [
      ['推移', '/trend', '推移'],
      ['履歴', '/history', '対戦履歴'],
      ['相手', '/opponents', '相手別の成績'],
      ['その他', '/settings', 'その他'],
      ['成績', '/', '成績'],
    ]) {
      await goTo(label);
      expect(window.location.pathname).toBe(path);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(heading);
      expect(within(nav()).getByRole('link', { current: 'page' })).toHaveTextContent(label);
      expect(document.title).toContain(heading);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('対戦が 0 件の人', () => {
  test.each(['/', '/trend', '/history', '/opponents'])(
    '%s で，まだ記録が無いことを伝える（0% などの数字を出さない）',
    (path) => {
      openApp(createRecords({ opponents: [] }), path);
      expect(main()).toHaveTextContent('まだ対戦の記録がありません');
      expect(main()).not.toHaveTextContent(/NaN|0%|undefined/);
    },
  );

  test('カレンダーは今月を出し，CSV は保存できない', async () => {
    openApp(createRecords({ opponents: [] }), '/trend');
    await click('カレンダー');
    expect(main()).toHaveTextContent('2026年4月');
    expect(main()).toHaveTextContent('練習 0日');

    await goTo('その他');
    expect(screen.getByRole('button', { name: 'CSV で保存する' })).toBeDisabled();
  });

  test('休みだけがある人は，練習日数と休みを見られる', async () => {
    openApp(createRecords({ rests: [{ id: 'r1', clubId: 'a', date: '2026-04-07', matchNo: 2 }] }));
    expect(stat('練習日数')).toBe('1日');
    expect(stat('対戦数')).toBe('0');

    await goTo('履歴');
    expect(main()).toHaveTextContent('2026年4月7日');
    expect(main()).toHaveTextContent('休み');
  });

  test('絞り込みで 0 件になっただけのときは，条件を変えるよう伝える', async () => {
    openApp(createPlayedRecords());
    await select('期間', '昨年度');
    expect(main()).toHaveTextContent('この条件の対戦はありません');
    await click('解除');
    expect(stat('対戦数')).toBe('4');
  });
});

describe('全部未記録の人', () => {
  const unrecorded = () =>
    createRecords({
      matches: [
        createMatchRecord('m2', { matchNo: 2, result: 'unrecorded', cardDiff: null }),
        createMatchRecord('m1', { result: 'unrecorded', cardDiff: null }),
      ],
    });

  test('対戦数に数え，勝率は 0% ではなく「-」', () => {
    openApp(unrecorded());
    const summary = screen.getByRole('region', { name: '勝率と対戦数' });
    expect(within(summary).getByText('-')).toBeInTheDocument();
    expect(summary).toHaveTextContent('0勝0敗・未記録2');
    expect(stat('対戦数')).toBe('2');
    expect(main()).not.toHaveTextContent(/NaN|0%/);
  });

  test.each(['/trend', '/history', '/opponents', '/opponents/sato'])(
    '%s でも 0% と出さない',
    (path) => {
      openApp(unrecorded(), path);
      expect(main()).toHaveTextContent('未記録2');
      expect(main()).not.toHaveTextContent(/NaN|0%/);
    },
  );
});

describe('成績', () => {
  test('一部の会だけ未設定なら，その会の成績が含まれていないことを知らせる', async () => {
    openApp(createPlayedRecords({ unlinkedClubNames: ['C会'] }));
    expect(main()).toHaveTextContent('その会の成績は含まれていません');

    await userEvent.click(screen.getByRole('link', { name: 'くわしく見る' }));
    const row = screen.getByText('C会').closest('li');
    expect(row).toHaveTextContent('未設定');
    expect(main()).toHaveTextContent('マスターに選手の設定を頼んで');
  });

  test('すべての会が設定済みなら，知らせない', () => {
    openApp(createPlayedRecords());
    expect(main()).not.toHaveTextContent('含まれていません');
  });

  test('複数の会の勝率は，会ごとの平均ではなく全試合から計算する', async () => {
    const loss = (id: string, matchNo: number) =>
      createMatchRecord(id, { clubId: 'b', matchNo, result: 'loss', opponentId: 'b-rival' });
    openApp(
      createRecords({
        clubs: [CLUB_A, CLUB_B],
        opponents: [SATO, createOpponent('b-rival', '高橋', 'たかはし', 'b')],
        matches: [loss('b3', 3), loss('b2', 2), loss('b1', 1), createMatchRecord('a1')],
      }),
    );
    const summary = () => screen.getByRole('region', { name: '勝率と対戦数' });
    expect(summary()).toHaveTextContent('25%');

    await select('かるた会', 'A会');
    expect(summary()).toHaveTextContent('100%');
    await goTo('相手');
    expect(main()).not.toHaveTextContent('高橋');
  });

  test('最近の調子と今の連勝は，期間の選択に従わない', async () => {
    openApp(createPlayedRecords());
    const recent = () => screen.getByRole('heading', { name: '最近の調子' }).closest('section');
    const before = recent()?.textContent;
    await select('期間', '期間を指定');
    await userEvent.type(screen.getByLabelText('開始日'), '2026-04-06');

    expect(stat('対戦数')).toBe('1');
    expect(recent()?.textContent).toBe(before);
  });
});

describe('履歴', () => {
  test('備考と休みを出し，絞り込んだときは休みを出さない', async () => {
    openApp(createPlayedRecords(), '/history');
    expect(main()).toHaveTextContent('調子が良い');
    expect(main()).toHaveTextContent('2026年4月7日');

    await click('負け');
    expect(opponentNames()).toEqual(['田中']);
    expect(main()).not.toHaveTextContent('2026年4月7日');
  });

  test.each(['佐', 'さと', 'sato'])('相手を「%s」で探せる', async (keyword) => {
    openApp(createPlayedRecords(), '/history');
    await userEvent.type(screen.getByRole('searchbox'), keyword);
    expect(opponentNames()).toEqual(['佐藤', '佐藤']);
  });
});

describe('相手の詳細から戻ったとき', () => {
  test('一覧の検索・並べ替え・絞り込み・見ていた位置を保つ', async () => {
    openApp(createPlayedRecords(), '/opponents');
    await select('期間', '今月');
    await userEvent.type(screen.getByRole('searchbox'), 'た');
    await select('並べ替え', '名前順');
    const listed = opponentNames();
    vi.stubGlobal('scrollY', 640);

    await userEvent.click(within(main()).getAllByRole('link', { name: /田中/ }).at(-1)!);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('田中 との対戦');
    expect(screen.getByRole('combobox', { name: '期間' })).toHaveValue('this-month');

    await click(/相手の一覧/);
    await waitFor(() => expect(window.location.pathname).toBe('/opponents'));
    expect(await screen.findByRole('searchbox')).toHaveValue('た');
    expect(screen.getByRole('combobox', { name: '並べ替え' })).toHaveDisplayValue('名前順');
    expect(screen.getByRole('combobox', { name: '期間' })).toHaveDisplayValue('今月');
    expect(opponentNames()).toEqual(listed);
    expect(window.scrollY).toBe(640);
  });

  test('履歴から開いたときは履歴に戻り，検索と勝敗の絞り込みを保つ', async () => {
    openApp(createPlayedRecords(), '/history');
    await click('勝ち');
    await userEvent.type(screen.getByRole('searchbox'), 'sato');
    await userEvent.click(within(main()).getAllByRole('link', { name: /佐藤/ })[0]);

    await click(/対戦履歴/);
    expect(await screen.findByRole('searchbox')).toHaveValue('sato');
    expect(window.location.pathname).toBe('/history');
    expect(screen.getByRole('button', { name: '勝ち', pressed: true })).toBeInTheDocument();
  });

  test('URL を直接開いたときは，相手の一覧へ戻る', async () => {
    openApp(createPlayedRecords(), '/opponents/sato');
    await click(/相手の一覧/);
    expect(window.location.pathname).toBe('/opponents');
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });
});

describe('相手の詳細', () => {
  test('その相手との通算だけを出す', () => {
    openApp(createPlayedRecords(), '/opponents/sato');
    expect(stat('対戦数')).toBe('2');
    expect(screen.getByRole('region', { name: 'この相手との成績' })).toHaveTextContent('2勝0敗');
  });

  test.each(['/opponents/stranger', '/opponents/%E0%A4%A'])(
    '対戦していない相手（%s）は，記録が無いと伝える',
    (path) => {
      openApp(createPlayedRecords(), path);
      expect(main()).toHaveTextContent('この相手との対戦の記録はありません');
    },
  );
});

describe('推移のカレンダー', () => {
  test('休みだけの日も練習日として選べる．期間の選択には従わない', async () => {
    openApp(createPlayedRecords());
    await select('期間', '昨年度');
    await goTo('推移');
    await click('カレンダー');
    expect(main()).toHaveTextContent('練習 3日');

    await click(/2026年4月7日.*休みのみ/);
    expect(screen.getByRole('heading', { name: /2026年4月7日/ })).toBeInTheDocument();
  });
});

describe('更新', () => {
  const refresh = () => userEvent.click(screen.getByRole('button', { name: '更新' }));

  test.each([
    ['圏外', () => fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))],
    [
      '503',
      () =>
        fetchMock.mockImplementation(async () =>
          Response.json({ status: 'error' }, { status: 503 }),
        ),
    ],
  ])('%sで失敗しても前の成績を残して知らせ，成功したら知らせを消す', async (_label, fail) => {
    openApp(createPlayedRecords());
    fail();
    await refresh();
    expect(await screen.findByRole('alert')).toHaveTextContent('更新できませんでした');
    expect(stat('対戦数')).toBe('4');

    // 失敗した後も，ほかの画面を見続けられる
    await goTo('履歴');
    expect(main()).toHaveTextContent('佐藤');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await goTo('成績');

    fetchMock.mockImplementation(async () =>
      Response.json({
        status: 'ok',
        records: createPlayedRecords({ matches: [createMatchRecord('m1')] }),
      }),
    );
    await refresh();
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(stat('対戦数')).toBe('1');
  });
});

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { MatchRecord, PersonalRecords } from '@personal/types/records';

const createMatchRecord = (id: string, clubId: string, date: string): MatchRecord => ({
  id,
  clubId,
  date,
  matchNo: 1,
  result: 'win',
  cardDiff: 5,
  myRank: 'C',
  opponentId: `rival-${clubId}`,
  opponentRank: 'C',
  teamMatchLabel: null,
  note: '',
});

const createRecords = (overrides: Partial<PersonalRecords> = {}): PersonalRecords => ({
  userId: 'user-1',
  today: '2026-04-10',
  clubs: [
    { id: 'a', name: 'A会', playerName: '自分' },
    { id: 'b', name: 'B会', playerName: '自分' },
  ],
  unlinkedClubNames: [],
  opponents: [],
  matches: [
    createMatchRecord('a-new', 'a', '2026-04-05'),
    createMatchRecord('b-new', 'b', '2026-04-01'),
    createMatchRecord('a-old', 'a', '2026-03-31'),
  ],
  rests: [{ id: 'b-rest', clubId: 'b', date: '2026-04-02', matchNo: 1 }],
  ...overrides,
});

/** アプリを開き直したのと同じ状態（モジュールの中の控えが無い）で，絞り込みの中身を出す */
async function openApp(records = createRecords()) {
  cleanup();
  vi.resetModules();
  const { RecordsProvider, useRecords } = await import('./records-context');

  function Probe() {
    const value = useRecords();
    return (
      <>
        <output>
          {JSON.stringify({
            ready: value.isFilterReady,
            clubId: value.clubId,
            period: value.period,
            scope: value.scopeLabel,
            matches: value.matches.map((m) => m.id),
            clubMatches: value.clubMatches.map((m) => m.id),
            rests: value.rests.map((r) => r.id),
          })}
        </output>
        <button onClick={() => value.updateFilter({ clubId: 'a' })}>A会</button>
        <button onClick={() => value.updateFilter({ period: 'this-fiscal-year' })}>今年度</button>
        <button
          onClick={() =>
            value.updateFilter({ period: 'custom', customRange: { from: '2026-04-01', to: null } })
          }
        >
          指定
        </button>
        <button onClick={value.resetFilter}>解除</button>
      </>
    );
  }
  const app = (
    <RecordsProvider initialRecords={records}>
      <Probe />
    </RecordsProvider>
  );
  return app;
}

const shown = () => JSON.parse(screen.getByRole('status').textContent ?? '');
const click = (name: string) => userEvent.click(screen.getByRole('button', { name }));

const DEFAULT = { clubId: 'all', period: 'all', matches: ['a-new', 'b-new', 'a-old'] };

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('絞り込み', () => {
  test('初めて開いたときは，すべての会・全期間', async () => {
    render(await openApp());
    expect(shown()).toMatchObject({ ...DEFAULT, ready: true, rests: ['b-rest'], scope: '全期間' });
  });

  test('会と期間で絞り込む．今年度は 4 月 1 日から', async () => {
    render(await openApp());
    await click('今年度');
    expect(shown()).toMatchObject({
      matches: ['a-new', 'b-new'],
      rests: ['b-rest'],
      scope: '今年度',
    });

    await click('A会');
    expect(shown()).toMatchObject({
      matches: ['a-new'],
      clubMatches: ['a-new', 'a-old'],
      rests: [],
      scope: '今年度・A会',
    });

    await click('解除');
    expect(shown()).toMatchObject(DEFAULT);
  });

  test('サーバーでの描画では，保存した絞り込みを読む前だと分かる', async () => {
    const html = renderToString(await openApp());
    expect(html).toContain('&quot;ready&quot;:false');
  });
});

describe('絞り込みの引き継ぎ', () => {
  test('開き直しても残る', async () => {
    render(await openApp());
    await click('A会');
    await click('指定');

    render(await openApp());
    expect(shown()).toMatchObject({ clubId: 'a', period: 'custom', matches: ['a-new'] });
  });

  test('別の人が開いたら初期値に戻す', async () => {
    render(await openApp());
    await click('A会');

    render(await openApp(createRecords({ userId: 'user-2' })));
    expect(shown()).toMatchObject(DEFAULT);
  });

  test('選んでいた会が今の所属に無ければ初期値に戻す', async () => {
    render(await openApp());
    await click('A会');
    await click('今年度');

    const clubs = [{ id: 'b', name: 'B会', playerName: '自分' }];
    render(await openApp(createRecords({ clubs })));
    expect(shown()).toMatchObject(DEFAULT);
  });

  test.each(['', '{', 'null', '[]', '"x"', '{"userId":"user-1"}'])(
    '保存した値が壊れていても（%s）落ちずに初期値に戻す',
    async (broken) => {
      render(await openApp());
      await click('A会');
      const [key] = Object.keys(window.localStorage);
      window.localStorage.setItem(key, broken);

      render(await openApp());
      expect(shown()).toMatchObject(DEFAULT);
    },
  );
});

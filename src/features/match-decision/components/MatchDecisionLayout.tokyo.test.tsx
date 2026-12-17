import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { LOCAL_TODAY_REFRESH_INTERVAL_MS } from '@/constants/date';
import { MATCH_DATE_MESSAGES } from '@/constants/messages';

import type { MatchPlayer } from '../utils/types';
import { SESSION_KEY } from '../hooks/match-decision-session';

import { MatchDecisionLayout } from './MatchDecisionLayout';

// 仕様（Issue #238）: 「確定・保存」の確認ダイアログに保存先の日付と試合番号を出す．
// - ダイアログを開くときに日付を取り直す（開く直前に日付が変わっていれば翌日・その日の次の番号を出す）
// - 開いたまま日付が変わったら，取得中（保存不可）を経て新しい日付・その日の次の番号に自動で更新する
// - 保存の POST の date・matchNo は表示どおり
// - 表示が変わる前に保存したときの中止（Issue #222）は残す
// 本ファイルは TZ=Asia/Tokyo 固定（vitest.tz-tokyo.config.ts）で実行される．
vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

vi.mock('@/features/grade-management/hooks/use-sort-settings', () => ({
  useSortSettings: () => ({ sortOrder: [] }),
}));

const NEXT_NO_PATH = '/api/matches/next-match-no';
const SAVE_PATH = '/api/matches';

/** 日本時間 2026-12-15 23:59:00 / 23:59:30 / 2026-12-16 0:00:30 */
const JST_1215_235900 = new Date('2026-12-15T14:59:00Z');
const JST_1215_235930 = new Date('2026-12-15T14:59:30Z');
const JST_1216_000030 = new Date('2026-12-15T15:00:30Z');

const players: MatchPlayer[] = [
  { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p4', name: '高橋美咲', rank: 'D', grade_option_id: null, name_kana: '', is_active: true },
];

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function seedDecidedPairs() {
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      pairs: [
        { player1Id: 'p1', player2Id: 'p2', note: '' },
        { player1Id: 'p3', player2Id: 'p4', note: '' },
      ],
      lockedIndices: [],
      restPlayerId: null,
      restLocked: false,
      referencePeriod: { type: 'all' },
      searchTimeLimit: 3000,
    }),
  );
}

/**
 * 日付ごとの「その日の最大の試合番号」を持つ API のモック．next-match-no は最大 +1 を返す．
 * hold に入れた日付の応答は release() を呼ぶまで返さない（取得中の表示を確かめるため）．
 * release() の後は待たせない（保存時の番号の取り直しは即座に返す）
 */
function mockApi(maxByDate: Record<string, number>, hold: string[] = []) {
  const pending: Array<() => void> = [];
  let holding = true;
  (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
    const u = String(url);
    if (u.startsWith(NEXT_NO_PATH)) {
      const date = new URL(u, 'http://localhost').searchParams.get('date') ?? '';
      const res = okRes({ matchNo: (maxByDate[date] ?? 0) + 1 });
      if (holding && hold.includes(date)) {
        return new Promise<Response>((resolve) => pending.push(() => resolve(res)));
      }
      return Promise.resolve(res);
    }
    if (u === SAVE_PATH) return Promise.resolve(okRes({}));
    return Promise.reject(new Error(`unexpected url: ${u}`));
  });
  return {
    release: () => {
      holding = false;
      for (const resolve of pending.splice(0)) resolve();
    },
  };
}

function savedBodies() {
  return (fetch as ReturnType<typeof vi.fn>).mock.calls
    .filter(([url]) => String(url) === SAVE_PATH)
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
}

/** 画面上部の日付バナー（ダイアログの外にある，日付だけの要素の親） */
function banner(date: string): HTMLElement {
  const dialog = screen.queryByRole('dialog');
  const el = screen
    .getAllByText(date, { exact: true })
    .find((e) => !(dialog && dialog.contains(e)));
  if (!el) throw new Error(`banner for ${date} not found`);
  return el.parentElement as HTMLElement;
}

function renderLayout() {
  return render(<MatchDecisionLayout players={players} history={[]} restHistory={[]} onSaved={vi.fn()} />);
}

describe('MatchDecisionLayout の保存の確認ダイアログ（日本時間の日付の変わり目）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
    // setTimeout は本物のまま（Testing Library の待機に使う）．日付と一定間隔の取り直しだけ偽にする
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  test('23:59 に開いた画面で，時計だけ 0:00 を過ぎてから「確定・保存」を押すと，ダイアログとバナーが翌日・その日の次の番号になり，その値で保存される', async () => {
    vi.setSystemTime(JST_1215_235900);
    seedDecidedPairs();
    // 前日は第 7 試合まである（取り違えると第 8 試合になる）
    mockApi({ '2026-12-15': 7, '2026-12-16': 2 });

    renderLayout();
    expect(await screen.findByText('第8試合')).toBeInTheDocument();
    expect(banner('2026-12-15')).toHaveTextContent('2026-12-15第8試合');

    // 時計だけ進める（一定間隔の取り直しはまだ来ない）
    vi.setSystemTime(JST_1216_000030);
    await userEvent.click(screen.getByRole('button', { name: '確定・保存' }));

    const dialog = screen.getByRole('dialog');
    await waitFor(() =>
      expect(dialog).toHaveTextContent('2026-12-16 第3試合として対戦データを保存しますか？'),
    );
    expect(dialog).not.toHaveTextContent('2026-12-15');
    expect(banner('2026-12-16')).toHaveTextContent('2026-12-16第3試合');
    expect(screen.queryByText('第8試合')).not.toBeInTheDocument();

    const save = within(dialog).getByRole('button', { name: '保存' });
    expect(save).toBeEnabled();
    await userEvent.click(save);

    await waitFor(() => expect(savedBodies()).toHaveLength(1));
    expect(savedBodies()[0]).toMatchObject({ date: '2026-12-16', matchNo: 3 });
    expect(screen.queryByText(MATCH_DATE_MESSAGES.changed)).not.toBeInTheDocument();
  });

  test('23:59 にダイアログを開いたまま 0:00 を過ぎると，取得中（保存不可）を経て翌日・新しい番号に変わり，その値で保存される', async () => {
    vi.setSystemTime(JST_1215_235930);
    seedDecidedPairs();
    const api = mockApi({ '2026-12-15': 7, '2026-12-16': 2 }, ['2026-12-16']);

    renderLayout();
    expect(await screen.findByText('第8試合')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '確定・保存' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('2026-12-15 第8試合として対戦データを保存しますか？');
    expect(within(dialog).getByRole('button', { name: '保存' })).toBeEnabled();

    // 開いたまま一定間隔（1 分）経ち，0:00:30 になる
    act(() => {
      vi.advanceTimersByTime(LOCAL_TODAY_REFRESH_INTERVAL_MS);
    });

    // 翌日の番号の取得中: 前日の番号は出さず，保存できない
    expect(dialog).toHaveTextContent('2026-12-16の対戦として保存します（試合番号を取得中…）');
    expect(dialog).not.toHaveTextContent('2026-12-15');
    expect(dialog).not.toHaveTextContent(/第\d+試合/);
    expect(within(dialog).getByRole('button', { name: '保存' })).toBeDisabled();
    expect(banner('2026-12-16')).not.toHaveTextContent(/第\d+試合/);

    // 翌日の番号が届く
    await act(async () => {
      api.release();
    });
    await waitFor(() =>
      expect(dialog).toHaveTextContent('2026-12-16 第3試合として対戦データを保存しますか？'),
    );
    expect(banner('2026-12-16')).toHaveTextContent('2026-12-16第3試合');

    const save = within(dialog).getByRole('button', { name: '保存' });
    expect(save).toBeEnabled();
    await userEvent.click(save);

    await waitFor(() => expect(savedBodies()).toHaveLength(1));
    expect(savedBodies()[0]).toMatchObject({ date: '2026-12-16', matchNo: 3 });
  });

  test('ダイアログを開いた後，表示が変わる前（一定間隔の取り直しの前）に 0:00 を過ぎて保存すると中止される（Issue #222）', async () => {
    vi.setSystemTime(JST_1215_235930);
    seedDecidedPairs();
    mockApi({ '2026-12-15': 7, '2026-12-16': 2 });

    renderLayout();
    expect(await screen.findByText('第8試合')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '確定・保存' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('2026-12-15 第8試合として対戦データを保存しますか？');

    // 時計だけ進める（ダイアログの表示はまだ前日のまま）
    vi.setSystemTime(JST_1216_000030);
    await userEvent.click(within(dialog).getByRole('button', { name: '保存' }));

    expect(await screen.findByText(MATCH_DATE_MESSAGES.changed)).toBeInTheDocument();
    expect(savedBodies()).toHaveLength(0);
    // 中止の後は表示が新しい日付になる
    await waitFor(() => expect(banner('2026-12-16')).toHaveTextContent('2026-12-16第3試合'));
  });
});

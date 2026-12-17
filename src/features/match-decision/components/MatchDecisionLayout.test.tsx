import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_NO_MESSAGES } from '@/constants/messages';
import { localToday } from '@/utils/local-date';

import type { MatchPlayer } from '../utils/types';
import { SESSION_KEY } from '../hooks/match-decision-session';

import { MatchDecisionLayout } from './MatchDecisionLayout';

// apiFetch はグローバル fetch へ引数をそのまま透過するモックにする
vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

// 並び順の設定は本テストの対象外なので固定値にする
vi.mock('@/features/grade-management/hooks/use-sort-settings', () => ({
  useSortSettings: () => ({ sortOrder: [] }),
}));

const NEXT_NO_PATH = '/api/matches/next-match-no';
const SAVE_PATH = '/api/matches';

const players: MatchPlayer[] = [
  { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p4', name: '高橋美咲', rank: 'D', grade_option_id: null, name_kana: '', is_active: true },
];

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function ngRes(error = '失敗しました') {
  return { ok: false, json: async () => ({ error }) } as Response;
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

function mockApi(nextNo: () => Promise<Response>, save: () => Promise<Response>) {
  (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
    const u = String(url);
    if (u.startsWith(NEXT_NO_PATH)) return nextNo();
    if (u === SAVE_PATH) return save();
    return Promise.reject(new Error(`unexpected url: ${u}`));
  });
}

async function saveViaDialog() {
  await userEvent.click(screen.getByRole('button', { name: '確定・保存' }));
  const dialog = await screen.findByRole('dialog');
  const buttons = within(dialog).getAllByRole('button');
  // 確認ダイアログの実行ボタン（キャンセル以外）を押す
  const confirm = buttons.find((b) => !/キャンセル/.test(b.textContent ?? ''));
  if (!confirm) throw new Error('confirm button not found');
  await userEvent.click(confirm);
}

// 仕様（Issue #192）: 「対戦を決める」画面の上部に日付と「第N試合」を表示する．
// 保存に成功すると次の番号に進む．番号の取得に失敗したら日付バナー内に alert を出す．
describe('MatchDecisionLayout の試合番号表示', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  test('対戦を決める画面に今日の日付と次の試合番号が表示される', async () => {
    mockApi(async () => okRes({ matchNo: 3 }), async () => okRes({}));
    const today = localToday();

    render(<MatchDecisionLayout players={players} history={[]} restHistory={[]} onSaved={vi.fn()} />);

    expect(await screen.findByText('第3試合')).toBeInTheDocument();
    expect(screen.getByText(today)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('保存に成功すると次の番号が表示される', async () => {
    seedDecidedPairs();
    let current = 3;
    const onSaved = vi.fn();
    mockApi(
      async () => okRes({ matchNo: current }),
      async () => {
        current += 1;
        return okRes({});
      },
    );

    render(<MatchDecisionLayout players={players} history={[]} restHistory={[]} onSaved={onSaved} />);
    expect(await screen.findByText('第3試合')).toBeInTheDocument();

    await saveViaDialog();

    expect(await screen.findByText('第4試合')).toBeInTheDocument();
    expect(screen.queryByText('第3試合')).not.toBeInTheDocument();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  test('番号の取得に失敗したら日付バナー内に alert を表示し，番号は出さない', async () => {
    mockApi(async () => ngRes(), async () => okRes({}));
    const today = localToday();

    render(<MatchDecisionLayout players={players} history={[]} restHistory={[]} onSaved={vi.fn()} />);

    // ユーザー判断: 保存時に番号を取り直すため，確認ダイアログと同じ「保存時に割り当てる」案内に揃える
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(MATCH_NO_MESSAGES.fetchFailedAssignOnSave);
    expect(alert).not.toHaveTextContent(MATCH_NO_MESSAGES.fetchFailed);
    const banner = screen.getByText(today).parentElement as HTMLElement;
    expect(banner).toContainElement(alert);
    expect(screen.queryByText(/第\d+試合/)).not.toBeInTheDocument();
  });
});

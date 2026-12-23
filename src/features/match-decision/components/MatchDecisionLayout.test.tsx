import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { MATCH_NO_MESSAGES } from '@/constants/messages';
import {
  createMatchDraftServer,
  draftOf,
  draftPair,
  draftPlayer,
  jsonRes,
  MatchDraftTestProvider,
  pid,
} from '@/test-utils/match-draft';
import { localToday } from '@/utils/local-date';

import { draftAfterCommit } from '../utils/draft-state';

import { MatchDecisionLayout } from './MatchDecisionLayout';

// 並び順の設定は本テストの対象外なので固定値にする
vi.mock('@/features/grade-management/hooks/use-sort-settings', () => ({
  useSortSettings: () => ({ sortOrder: [] }),
}));

const NEXT_NO_PATH = '/api/matches/next-match-no';

/** 全員のペアが決まっている（保存できる）下書き */
const DECIDED = draftOf({
  participantIds: [1, 2, 3, 4].map(pid),
  pairs: [draftPair(pid(1), pid(2)), draftPair(pid(3), pid(4))],
});

let server: ReturnType<typeof createMatchDraftServer>;

/** @param nextNo - next-match-no の応答 */
function mockApi(nextNo: () => Response, draft = DECIDED) {
  server = createMatchDraftServer({ players: [1, 2, 3, 4].map((n) => draftPlayer(n)), draft });
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const u = String(url);
    if (u.startsWith(NEXT_NO_PATH)) return nextNo();
    return server.handle(u, init) ?? Promise.reject(new Error(`unexpected url: ${u}`));
  });
}

function renderLayout(onSaved = vi.fn()) {
  render(<MatchDecisionLayout history={[]} restHistory={[]} onSaved={onSaved} />, {
    wrapper: MatchDraftTestProvider,
  });
}

async function saveViaDialog() {
  await userEvent.click(await screen.findByRole('button', { name: '確定・保存' }));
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
    mockApi(() => jsonRes({ matchNo: 3 }), { ...DECIDED, pairs: [] });
    const today = localToday();

    renderLayout();

    expect(await screen.findByText('第3試合')).toBeInTheDocument();
    expect(screen.getByText(today)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('保存に成功すると次の番号が表示される', async () => {
    const onSaved = vi.fn();
    mockApi(() => jsonRes({ matchNo: 3 + server.commits.length }));

    renderLayout(onSaved);
    expect(await screen.findByText('第3試合')).toBeInTheDocument();

    await saveViaDialog();

    expect(await screen.findByText('第4試合')).toBeInTheDocument();
    expect(screen.queryByText('第3試合')).not.toBeInTheDocument();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  test('番号の取得に失敗したら日付バナー内に alert を表示し，番号は出さない', async () => {
    mockApi(() => jsonRes({ error: '失敗しました' }, 500), { ...DECIDED, pairs: [] });
    const today = localToday();

    renderLayout();

    // ユーザー判断: 保存時に番号を取り直すため，確認ダイアログと同じ「保存時に割り当てる」案内に揃える
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(MATCH_NO_MESSAGES.fetchFailedAssignOnSave);
    expect(alert).not.toHaveTextContent(MATCH_NO_MESSAGES.fetchFailed);
    const banner = screen.getByText(today).parentElement as HTMLElement;
    expect(banner).toContainElement(alert);
    expect(screen.queryByText(/第\d+試合/)).not.toBeInTheDocument();
  });

  // 仕様（SPEC_01 対戦決定 9）: 他の人が先に下書きを変えていれば確認を促し，先に保存していればそう伝えて何も作らない
  test.each([
    {
      label: '組み合わせを変えていた',
      change: () => server.writeByOther({ ...DECIDED, pairs: [draftPair(pid(1), pid(3)), draftPair(pid(2), pid(4))] }),
      message: MATCH_DRAFT_MESSAGES.changedByOthers,
    },
    {
      label: '同じ組み合わせを保存していた',
      change: () => server.writeByOther(draftAfterCommit(DECIDED)),
      message: MATCH_DRAFT_MESSAGES.alreadySaved,
    },
  ])('保存しようとしたら他の人が先に$labelとき，理由を表示して保存済みにしない', async ({ change, message }) => {
    const onSaved = vi.fn();
    mockApi(() => jsonRes({ matchNo: 3 }));
    renderLayout(onSaved);
    await screen.findByRole('button', { name: '確定・保存' });
    change();

    await saveViaDialog();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

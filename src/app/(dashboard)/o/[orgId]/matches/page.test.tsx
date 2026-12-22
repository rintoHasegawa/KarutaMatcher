import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { renderWithAuth } from '@/test-utils/auth';
import { createMatchDraftServer, draftOf, draftPlayer, jsonRes, pid } from '@/test-utils/match-draft';
import { localToday } from '@/utils/local-date';

const replace = vi.fn();
const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
}));

import MatchesLayout from './layout';
import MatchesPage from './page';

const ORG_ID = 'test-org-id';
// 仕様（Issue #196）: 今日の日付はローカル時刻（利用者のブラウザ）の日付
const TODAY = localToday();

const PLAYERS = [
  draftPlayer(1, { name: 'あ選手', name_kana: 'アセンシュ' }),
  draftPlayer(2, { name: 'い選手', name_kana: 'イセンシュ' }),
];

function setupServer(options: Partial<Parameters<typeof createMatchDraftServer>[0]> = {}) {
  const server = createMatchDraftServer({ players: PLAYERS, ...options });
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const path = String(url);
    if (path.startsWith('/api/matches/next-match-no')) return jsonRes({ matchNo: 3 });
    if (path.startsWith('/api/sort-settings')) return jsonRes({ sortOrder: ['name'] });
    return server.handle(url, init) ?? jsonRes([]);
  });
  return server;
}

/** 下書きの Provider は layout にあるため，layout ごと描画する */
function renderPage(options?: Parameters<typeof renderWithAuth>[1]) {
  return renderWithAuth(
    <MatchesLayout>
      <MatchesPage />
    </MatchesLayout>,
    options,
  );
}

describe('MatchesPage（参加者選択）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
    replace.mockClear();
    push.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  test('取得が終わるまでは読み込み中を表示する', () => {
    (fetch as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));

    renderPage();

    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
  });

  // 仕様（SPEC_01 対戦決定 画面 1）: 画面上部に今日の日付と次の試合番号を表示する
  test('選手一覧を取得して表示し，今日の日付と次の試合番号を表示する', async () => {
    setupServer();

    renderPage();

    expect(await screen.findByText('あ選手')).toBeInTheDocument();
    expect(screen.getByText('い選手')).toBeInTheDocument();
    expect(screen.getByText(TODAY)).toBeInTheDocument();
    expect(screen.getByText('第3試合')).toBeInTheDocument();
  });

  test('選手が 0 件なら登録を促すメッセージを表示する', async () => {
    setupServer({ players: [] });

    renderPage();

    expect(
      await screen.findByText('選手が登録されていません。先に選手を登録してください。'),
    ).toBeInTheDocument();
  });

  // 仕様（SPEC_01 対戦決定 画面 1）: 2 名以上選択すると「対戦決めに進む」ボタンが有効になる
  test('2 名未満では「対戦決めに進む」が押せず，2 名選ぶと有効になる', async () => {
    const user = userEvent.setup();
    const server = setupServer();

    renderPage();
    await screen.findByText('あ選手');

    const proceed = screen.getByRole('button', { name: '対戦決めに進む' });
    expect(proceed).toBeDisabled();

    await user.click(screen.getByText('あ選手'));
    expect(proceed).toBeDisabled();
    expect(screen.getByText('2人以上選択してください')).toBeInTheDocument();

    await user.click(screen.getByText('い選手'));
    expect(proceed).toBeEnabled();

    await user.click(proceed);

    // 選択した参加者は共有の下書きに保存され，対戦決定画面へ引き継がれる
    await waitFor(() => expect(server.draft().participantIds).toEqual([pid(1), pid(2)]));
    expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/matches/decide`);
  });

  // 仕様（SPEC_02 権限）: viewer は対戦決定フローに入れない（履歴へ戻す）
  test('viewer ロールでは何も描画せず，選手・下書きを取得しない', async () => {
    setupServer();

    const { container } = renderPage({ session: { role: 'viewer' } });

    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/o/${ORG_ID}/history`));
    expect(container).toBeEmptyDOMElement();
    const paths = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(paths.filter((path) => /^\/api\/(players|match-draft)/.test(path))).toEqual([]);
  });

  // 仕様（SPEC_01「下書きの共有」）: 再読み込みや別の端末でも続きから決められる
  test('保存済みの下書きの参加者を選んだ状態で開く', async () => {
    setupServer({ draft: draftOf({ participantIds: [pid(1), pid(2)] }) });

    renderPage();

    expect(await screen.findByText('参加（2）')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '対戦決めに進む' })).toBeEnabled();
  });

  test('下書きを取得できなければ理由を出し，参加者を選ばせない', async () => {
    const server = setupServer();
    server.on.get.push(() => jsonRes({ error: 'x' }, 500));

    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(MATCH_DRAFT_MESSAGES.loadFailed);
    expect(screen.queryByText('あ選手')).not.toBeInTheDocument();
  });
});

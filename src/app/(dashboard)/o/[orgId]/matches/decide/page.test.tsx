import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useMatchDraft } from '@/features/match-decision/contexts/match-draft-context';
import { renderWithAuth } from '@/test-utils/auth';
import { createMatchDraftServer, draftOf, draftPlayer, jsonRes, pid } from '@/test-utils/match-draft';
import { emitDbChange, emitDraftChange } from '@/test-utils/realtime';

const replace = vi.fn();
const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
}));

vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

// 対戦決定 UI 自体は別テスト（MatchDecisionLayout 配下のコンポーネント）で検証するため、
// ここではページが渡すデータ（履歴）と下書きの参加者だけを観測できるスタブに差し替える。
vi.mock('@/features/match-decision/components/MatchDecisionLayout', () => ({
  MatchDecisionLayout: function LayoutStub({ history, restHistory }: { history: unknown[]; restHistory: unknown[] }) {
    const { state } = useMatchDraft();
    const participants = state?.allPlayers.filter((p) => state.selectedIds.has(p.id)) ?? [];
    return (
      <div data-testid="layout">
        <span data-testid="players">{participants.map((p) => p.name).join(',')}</span>
        <span data-testid="history-count">{history.length}</span>
        <span data-testid="rest-count">{restHistory.length}</span>
      </div>
    );
  },
}));

import MatchesLayout from '../layout';
import MatchDecidePage from './page';

const ORG_ID = 'test-org-id';
const MATCHES_PATH = `/o/${ORG_ID}/matches`;

const PLAYERS = [
  draftPlayer(1, { name: 'あ選手' }),
  draftPlayer(2, { name: 'い選手' }),
  draftPlayer(3, { name: 'う選手' }),
];

/** 下書きの参加者と，対戦履歴・休み履歴の GET を仕込む */
function setup(participantIds?: string[], history: { matches?: unknown[]; rests?: unknown[] } = {}) {
  const server = createMatchDraftServer({
    players: PLAYERS,
    draft: participantIds && draftOf({ participantIds }),
  });
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const path = String(url);
    if (path.startsWith('/api/matches')) return jsonRes(history.matches ?? []);
    if (path.startsWith('/api/match-rests')) return jsonRes(history.rests ?? []);
    return server.handle(url, init) ?? jsonRes([]);
  });
  return server;
}

function renderPage(options?: Parameters<typeof renderWithAuth>[1]) {
  return renderWithAuth(
    <MatchesLayout>
      <MatchDecidePage />
    </MatchesLayout>,
    options,
  );
}

function fetchedPaths() {
  return vi.mocked(fetch).mock.calls.map(([url]) => String(url));
}

describe('MatchDecidePage', () => {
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

  // 仕様（SPEC_01 対戦決定）: 画面 1 で 2 名以上選択して初めて画面 2 へ進める。
  // 参加者が足りない状態で直接開かれた場合は参加者選択（/matches）へ戻す。
  test.each([
    { label: '下書きがまだ無い', ids: undefined },
    { label: '参加者が 0 名', ids: [] },
    { label: '参加者が 1 名だけ', ids: [pid(1)] },
    { label: '2 名選んでいたが 1 名は選手から削除された', ids: [pid(1), pid(9)] },
  ])('$labelなら，履歴を取得せず参加者選択へ戻す', async ({ ids }) => {
    setup(ids);

    renderPage();

    await waitFor(() => expect(replace).toHaveBeenCalledWith(MATCHES_PATH));
    expect(screen.queryByTestId('layout')).not.toBeInTheDocument();
    expect(fetchedPaths()).not.toContain('/api/matches');
  });

  test('下書きを取得し終えるまでは，読み込み中を表示し参加者選択へ戻さない', async () => {
    const server = setup([pid(1), pid(2)]);
    let release = () => {};
    server.on.get.push((respond) => new Promise((resolve) => (release = () => resolve(respond()))));

    renderPage();

    await waitFor(() => expect(server.gets).toBe(1));
    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();

    release();
    expect(await screen.findByTestId('layout')).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  test('参加者が 2 名以上なら対戦履歴・休み履歴を取得し，下書きの参加者で対戦決定 UI を出す', async () => {
    setup([pid(1), pid(3)], {
      matches: [{ id: 'm1' }, { id: 'm2' }],
      rests: [{ player_id: pid(2), date: '2026-04-01', match_no: 1 }],
    });

    renderPage();

    expect(await screen.findByTestId('layout')).toBeInTheDocument();
    expect(screen.getByTestId('players')).toHaveTextContent('あ選手,う選手');
    expect(screen.getByTestId('history-count')).toHaveTextContent('2');
    expect(screen.getByTestId('rest-count')).toHaveTextContent('1');
    expect(replace).not.toHaveBeenCalled();
  });

  test('開いた後に他の人が参加者を減らしたら，別の画面へ移らず不足の案内を出す', async () => {
    const server = setup([pid(1), pid(2)]);
    renderPage();
    await screen.findByTestId('layout');

    server.writeByOther(draftOf({ participantIds: [pid(1)] }));
    emitDraftChange(server.row.version);

    expect(await screen.findByText('有効な参加者が不足しています。')).toBeInTheDocument();
    expect(screen.queryByTestId('layout')).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '← 参加者選択に戻る' })).toHaveAttribute('href', MATCHES_PATH);
  });

  test('他の人が対戦を保存したら，組み合わせの計算に使う履歴を取り直す', async () => {
    const history = { matches: [{ id: 'm1' }] };
    setup([pid(1), pid(2)], history);
    renderPage();
    await screen.findByTestId('layout');

    history.matches.push({ id: 'm2' });
    emitDbChange('matches');

    await waitFor(() => expect(screen.getByTestId('history-count')).toHaveTextContent('2'));
  });

  // 仕様（SPEC_02 権限）: viewer は対戦決定を行えない
  test('viewer ロールでは何も描画せず取得も行わない', async () => {
    setup([pid(1), pid(2)]);

    const { container } = renderPage({ session: { role: 'viewer' } });

    await waitFor(() => expect(replace).toHaveBeenCalledWith(MATCHES_PATH));
    expect(container).toBeEmptyDOMElement();
    expect(fetch).not.toHaveBeenCalled();
  });
});

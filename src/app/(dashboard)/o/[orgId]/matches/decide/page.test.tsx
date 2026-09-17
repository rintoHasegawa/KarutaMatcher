import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';

const replace = vi.fn();
const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
}));

// 対戦決定 UI 自体は別テスト（MatchDecisionLayout 配下のコンポーネント）で検証するため、
// ここではページが渡すデータ（参加者・履歴）だけを観測できるスタブに差し替える。
vi.mock('@/features/match-decision/components/MatchDecisionLayout', () => ({
  MatchDecisionLayout: ({
    players,
    history,
    restHistory,
  }: {
    players: { id: string; name: string }[];
    history: unknown[];
    restHistory: unknown[];
  }) => (
    <div data-testid="layout">
      <span data-testid="players">{players.map((p) => p.name).join(',')}</span>
      <span data-testid="history-count">{history.length}</span>
      <span data-testid="rest-count">{restHistory.length}</span>
    </div>
  ),
}));

import MatchDecidePage from './page';

const ORG_ID = 'test-org-id';
const MATCHES_PATH = `/o/${ORG_ID}/matches`;

function apiPlayer(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    org_id: ORG_ID,
    name,
    name_kana: name,
    grade_option_id: null,
    rank: 'C',
    is_guest: false,
    is_active: true,
    guest_org_name: null,
    deleted_at: null,
    grade_options: { label: '一般', sort_order: 1 },
    ...overrides,
  };
}

function okRes(data: unknown) {
  return { ok: true, json: async () => data };
}

/** 選手 / 対戦履歴 / 休み履歴の 3 つの GET を仕込む */
function setupFetch(opts?: { players?: unknown[]; matches?: unknown[]; rests?: unknown[] }) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string) => {
    const path = String(url);
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(opts?.players ?? []));
    if (path.startsWith('/api/matches')) return Promise.resolve(okRes(opts?.matches ?? []));
    if (path.startsWith('/api/match-rests')) return Promise.resolve(okRes(opts?.rests ?? []));
    return Promise.resolve(okRes([]));
  });
  return fetchMock;
}

function setParticipants(ids: string[]) {
  sessionStorage.setItem('selectedParticipantIds', JSON.stringify(ids));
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
  // 参加者が渡っていない状態で直接開かれた場合は参加者選択（/matches）へ戻す。
  describe('参加者が不足している場合の差し戻し', () => {
    test('参加者が未選択（sessionStorage 未設定）なら参加者選択へ戻す', async () => {
      const fetchMock = setupFetch();

      renderWithAuth(<MatchDecidePage />);

      await waitFor(() => expect(replace).toHaveBeenCalledWith(MATCHES_PATH));
      expect(fetchMock).not.toHaveBeenCalled();
    });

    test('参加者が 1 名だけなら参加者選択へ戻す', async () => {
      setParticipants(['p1']);
      const fetchMock = setupFetch();

      renderWithAuth(<MatchDecidePage />);

      await waitFor(() => expect(replace).toHaveBeenCalledWith(MATCHES_PATH));
      expect(fetchMock).not.toHaveBeenCalled();
    });

    test('参加者が 0 件の配列でも参加者選択へ戻す', async () => {
      setParticipants([]);
      setupFetch();

      renderWithAuth(<MatchDecidePage />);

      await waitFor(() => expect(replace).toHaveBeenCalledWith(MATCHES_PATH));
    });
  });

  describe('参加者が 2 名以上の場合', () => {
    test('選手・対戦履歴・休み履歴を取得し，参加者だけを対戦決定 UI へ渡す', async () => {
      setParticipants(['p1', 'p3']);
      const fetchMock = setupFetch({
        players: [apiPlayer('p1', 'あ選手'), apiPlayer('p2', 'い選手'), apiPlayer('p3', 'う選手')],
        matches: [{ id: 'm1' }, { id: 'm2' }],
        rests: [{ player_id: 'p2', date: '2026-04-01', match_no: 1 }],
      });

      renderWithAuth(<MatchDecidePage />);

      // パターンB のマイクロタスク退避があるため findBy* で待つ
      expect(await screen.findByTestId('layout')).toBeInTheDocument();
      expect(screen.getByTestId('players')).toHaveTextContent('あ選手,う選手');
      expect(screen.getByTestId('history-count')).toHaveTextContent('2');
      expect(screen.getByTestId('rest-count')).toHaveTextContent('1');

      expect(replace).not.toHaveBeenCalled();
      const paths = fetchMock.mock.calls.map(([url]) => String(url));
      expect(paths.some((p) => p.startsWith('/api/players'))).toBe(true);
      expect(paths).toContain('/api/matches');
      expect(paths).toContain('/api/match-rests');
    });

    test('取得が終わるまでは読み込み中を表示する', () => {
      setParticipants(['p1', 'p2']);
      (fetch as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));

      renderWithAuth(<MatchDecidePage />);

      expect(screen.getByText('読み込み中...')).toBeInTheDocument();
    });

    test('取得した選手に参加者が 2 名そろわない場合は不足メッセージを表示する', async () => {
      setParticipants(['p1', 'deleted-player']);
      setupFetch({ players: [apiPlayer('p1', 'あ選手')] });

      renderWithAuth(<MatchDecidePage />);

      expect(await screen.findByText('有効な参加者が不足しています。')).toBeInTheDocument();
      expect(screen.queryByTestId('layout')).not.toBeInTheDocument();
      // 参加者は 2 件あるので参加者選択への自動差し戻しは起きない（戻るリンクで戻す）
      expect(replace).not.toHaveBeenCalled();
      expect(screen.getByRole('link', { name: '← 参加者選択に戻る' })).toHaveAttribute(
        'href',
        MATCHES_PATH,
      );
    });
  });

  // 仕様（SPEC_02 権限）: viewer は対戦決定を行えない
  test('viewer ロールでは何も描画せず取得も行わない', async () => {
    setParticipants(['p1', 'p2']);
    const fetchMock = setupFetch({ players: [apiPlayer('p1', 'あ選手'), apiPlayer('p2', 'い選手')] });

    const { container } = renderWithAuth(<MatchDecidePage />, { session: { role: 'viewer' } });

    await waitFor(() => expect(replace).toHaveBeenCalledWith(MATCHES_PATH));
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

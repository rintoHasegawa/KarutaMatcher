import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { LOCAL_TODAY_REFRESH_INTERVAL_MS } from '@/constants/date';
import { renderWithAuth } from '@/test-utils/auth';
import { createMatchDraftServer, draftOf, draftPlayer, jsonRes, pid } from '@/test-utils/match-draft';

// 仕様（Issue #196）: 対戦を決める画面に出す今日の日付は利用者のローカル時刻の日付．
// 本ファイルは TZ=Asia/Tokyo 固定（vitest.config.ts の tz-tokyo プロジェクト）で実行される．
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

import MatchesLayout from './layout';
import MatchesPage from './page';

let server: ReturnType<typeof createMatchDraftServer>;

function renderPage() {
  renderWithAuth(
    <MatchesLayout>
      <MatchesPage />
    </MatchesLayout>,
  );
}

describe('MatchesPage の今日の日付（日本時間の早朝）', () => {
  beforeEach(() => {
    server = createMatchDraftServer({ players: [draftPlayer(1, { name: 'あ選手' })] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = String(url);
        if (path.startsWith('/api/matches/next-match-no')) {
          const date = new URL(path, 'http://localhost').searchParams.get('date');
          return jsonRes({ matchNo: date === '2026-12-16' ? 4 : date === '2026-12-15' ? 8 : 99 });
        }
        if (path.startsWith('/api/sort-settings')) return jsonRes({ sortOrder: ['name'] });
        return server.handle(path, init) ?? jsonRes([]);
      }),
    );
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  test('日本時間 12/16 0:30 には 12/16 と，その日の次の試合番号を表示する', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T15:30:00Z'));

    renderPage();

    expect(await screen.findByRole('heading', { name: '参加者（0名）' })).toBeInTheDocument();
    expect(screen.getByText('2026-12-16')).toBeInTheDocument();
    expect(await screen.findByText('第4試合')).toBeInTheDocument();
  });

  // 仕様（Issue #222）: 開いたまま日をまたいだら，表示の日付と試合番号を新しい日付のものに更新する
  test('日本時間 23:59:30 に開いたまま 0:00 を過ぎると，取り直しの間隔の後に新しい日付と番号を表示する', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-15T14:59:30Z'));

    renderPage();

    expect(await screen.findByRole('heading', { name: '参加者（0名）' })).toBeInTheDocument();
    expect(screen.getByText('2026-12-15')).toBeInTheDocument();
    expect(await screen.findByText('第8試合')).toBeInTheDocument();

    vi.setSystemTime(new Date('2026-12-15T15:00:30Z'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCAL_TODAY_REFRESH_INTERVAL_MS);
    });

    expect(await screen.findByText('2026-12-16')).toBeInTheDocument();
    expect(screen.queryByText('2026-12-15')).not.toBeInTheDocument();
    expect(await screen.findByText('第4試合')).toBeInTheDocument();
    expect(screen.queryByText('第8試合')).not.toBeInTheDocument();
  });

  test('画面に戻ったとき（visibilitychange）に日付が変わっていれば，新しい日付と番号を表示する', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T14:59:30Z'));

    renderPage();
    expect(await screen.findByText('第8試合')).toBeInTheDocument();

    vi.setSystemTime(new Date('2026-12-15T15:00:30Z'));
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(await screen.findByText('2026-12-16')).toBeInTheDocument();
    expect(await screen.findByText('第4試合')).toBeInTheDocument();
  });

  // 仕様（SPEC_01「下書きの共有」）: 前の日の下書きは空．最後の操作から 3 時間以内なら続きとして使う
  test.each([
    { label: '3 時間以内なら続きとして表示する', updatedAt: '2026-12-15T12:31:00Z', selected: 1 },
    { label: '3 時間を過ぎていれば空として表示する', updatedAt: '2026-12-15T12:29:00Z', selected: 0 },
  ])('日本時間 12/16 0:30 に 12/15 の下書きを開くと，最後の操作から$label', async ({ updatedAt, selected }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T15:30:00Z'));
    server.row = { version: 5, date: '2026-12-15', state: draftOf({ participantIds: [pid(1)] }), updatedAt };

    renderPage();

    expect(await screen.findByRole('heading', { name: `参加者（${selected}名）` })).toBeInTheDocument();
    expect(screen.getByText('2026-12-16')).toBeInTheDocument();
  });
});

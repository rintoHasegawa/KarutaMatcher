import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { LOCAL_TODAY_REFRESH_INTERVAL_MS } from '@/constants/date';
import { renderWithAuth } from '@/test-utils/auth';

// 仕様（Issue #196）: 参加者選択の画面に出す今日の日付は利用者のローカル時刻の日付．
// 本ファイルは TZ=Asia/Tokyo 固定（vitest.config.ts の tz-tokyo プロジェクト）で実行される．
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

import MatchesPage from './page';

function okRes(data: unknown) {
  return { ok: true, json: async () => data };
}

const player = {
  id: 'p1',
  org_id: 'test-org-id',
  name: 'あ選手',
  name_kana: 'アセンシュ',
  grade_option_id: null,
  rank: 'C',
  is_guest: false,
  is_active: true,
  guest_org_name: null,
  deleted_at: null,
  grade_options: { label: '一般', sort_order: 1 },
};

describe('MatchesPage の今日の日付（日本時間の早朝）', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const path = String(url);
        if (path.startsWith('/api/matches/next-match-no')) {
          const date = new URL(path, 'http://localhost').searchParams.get('date');
          return Promise.resolve(
            okRes({ matchNo: date === '2026-12-16' ? 4 : date === '2026-12-15' ? 8 : 99 }),
          );
        }
        if (path.startsWith('/api/players')) return Promise.resolve(okRes([player]));
        if (path.startsWith('/api/sort-settings')) return Promise.resolve(okRes({ sortOrder: ['name'] }));
        return Promise.resolve(okRes([]));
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

    renderWithAuth(<MatchesPage />);

    expect(await screen.findByText('あ選手')).toBeInTheDocument();
    expect(screen.getByText('2026-12-16')).toBeInTheDocument();
    expect(await screen.findByText('第4試合')).toBeInTheDocument();
  });

  // 仕様（Issue #222）: 開いたまま日をまたいだら，表示の日付と試合番号を新しい日付のものに更新する
  test('日本時間 23:59:30 に開いたまま 0:00 を過ぎると，取り直しの間隔の後に新しい日付と番号を表示する', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-15T14:59:30Z'));

    renderWithAuth(<MatchesPage />);

    expect(await screen.findByText('あ選手')).toBeInTheDocument();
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

    renderWithAuth(<MatchesPage />);
    expect(await screen.findByText('第8試合')).toBeInTheDocument();

    vi.setSystemTime(new Date('2026-12-15T15:00:30Z'));
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(await screen.findByText('2026-12-16')).toBeInTheDocument();
    expect(await screen.findByText('第4試合')).toBeInTheDocument();
  });
});

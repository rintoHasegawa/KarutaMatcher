import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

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
          return Promise.resolve(okRes({ matchNo: date === '2026-12-16' ? 4 : 99 }));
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
});

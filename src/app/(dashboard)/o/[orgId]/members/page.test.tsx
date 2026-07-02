import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// useSession は AuthProvider 内でのみ動作するため、role を持つセッションを返すようモックする
const mockSession = {
  userId: 'me',
  orgId: 'org1',
  role: 'admin' as const,
  email: 'me@example.com',
};

vi.mock('@/contexts/auth-context', () => ({
  useSession: () => mockSession,
}));

import MembersPage from './page';

/**
 * 特性化テスト（characterization test）
 * 現状の表示挙動をそのまま固定する。
 */

const sampleMembers = [
  { id: 'me', email: 'me@example.com', role: 'admin', createdAt: '2026-01-01' },
  { id: 'u2', email: 'editor@example.com', role: 'editor', createdAt: '2026-01-02' },
];

function okRes(data: unknown) {
  return { ok: true, json: async () => data };
}

describe('MembersPage（特性化テスト）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('ロード中は「読み込み中...」が表示される', () => {
    // fetch を未解決のまま保留させ、ローディング表示を観測する
    (fetch as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));

    render(<MembersPage />);

    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
  });

  test('ロード後にメンバーの email が表示され、ローディングが消える', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes(sampleMembers));

    render(<MembersPage />);

    await waitFor(() =>
      expect(screen.getByText('editor@example.com')).toBeInTheDocument(),
    );
    expect(screen.getByText('me@example.com')).toBeInTheDocument();
    expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument();
    // apiFetch 経由になったため x-org-id ヘッダ付きの第 2 引数が付く
    expect(fetch).toHaveBeenCalledWith('/api/members', expect.anything());
  });

  test('権限が無いロールではアクセス不可メッセージが表示される', () => {
    mockSession.role = 'editor' as never;
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes(sampleMembers));

    render(<MembersPage />);

    expect(
      screen.getByText('この機能にアクセスする権限がありません。'),
    ).toBeInTheDocument();

    // 後続テストへ影響しないよう admin に戻す
    mockSession.role = 'admin' as never;
  });
});

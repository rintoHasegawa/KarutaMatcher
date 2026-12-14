import { StrictMode, useEffect } from 'react';
import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ORG_ID_HEADER } from '@/constants/org';
import { apiFetch } from '@/lib/api/client';

import { OrgProvider, useOrgId } from './org-context';

/**
 * 仕様（SPEC_02「マルチテナント」）: API はクライアントが付与する x-org-id ヘッダから対象かるた会を解決する．
 * OrgProvider 配下のクライアントコンポーネントが apiFetch で API を呼ぶとき，
 * ページ初回表示（開発時の StrictMode を含む）でも x-org-id が付いていなければならない（Issue #96）．
 */

/** fetch モックの各呼び出しに付いた x-org-id を取り出す */
function sentOrgIds(fetchMock: ReturnType<typeof vi.fn>): (string | null)[] {
  return fetchMock.mock.calls.map((call) =>
    new Headers((call[1] as RequestInit | undefined)?.headers).get(ORG_ID_HEADER),
  );
}

/** マウント時（と依存の変化時）に effect から API を呼ぶ子コンポーネント */
function FetchOnMount({ path = '/api/players' }: { path?: string }) {
  const orgId = useOrgId();
  useEffect(() => {
    void apiFetch(`${path}?org=${orgId}`);
  }, [orgId, path]);
  return <p>{orgId}</p>;
}

describe('OrgProvider', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('useOrgId で供給した orgId を取得できる', () => {
    const { getByText } = render(
      <OrgProvider orgId="org-a">
        <FetchOnMount />
      </OrgProvider>,
    );
    expect(getByText('org-a')).toBeInTheDocument();
  });

  test('OrgProvider の外で useOrgId を使うとエラーになる', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<FetchOnMount />)).toThrow(/OrgProvider/);
  });

  test('子の effect から apiFetch すると x-org-id が付く', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    render(
      <OrgProvider orgId="org-a">
        <FetchOnMount />
      </OrgProvider>,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentOrgIds(fetchMock)).toEqual(['org-a']);
  });

  test('StrictMode（effect の 実行→クリーンアップ→再実行）でも子の全ての API 呼び出しに x-org-id が付く（Issue #96）', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    render(
      <StrictMode>
        <OrgProvider orgId="org-a">
          <FetchOnMount />
        </OrgProvider>
      </StrictMode>,
    );

    // StrictMode では子の effect が 2 回実行される．どちらの呼び出しにもヘッダが必要
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sentOrgIds(fetchMock)).toEqual(['org-a', 'org-a']);
  });

  test('StrictMode で複数の子が API を呼んでも全ての呼び出しに x-org-id が付く', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    render(
      <StrictMode>
        <OrgProvider orgId="org-a">
          <FetchOnMount path="/api/players/p1" />
          <FetchOnMount path="/api/grade-options" />
        </OrgProvider>
      </StrictMode>,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(sentOrgIds(fetchMock)).toEqual(['org-a', 'org-a', 'org-a', 'org-a']);
  });

  test('かるた会を切り替えると，以降の API 呼び出しは新しい x-org-id で送られる', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    const { rerender } = render(
      <StrictMode>
        <OrgProvider orgId="org-a">
          <FetchOnMount />
        </OrgProvider>
      </StrictMode>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    fetchMock.mockClear();

    rerender(
      <StrictMode>
        <OrgProvider orgId="org-b">
          <FetchOnMount />
        </OrgProvider>
      </StrictMode>,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentOrgIds(fetchMock).every((id) => id === 'org-b')).toBe(true);
  });

  test('OrgProvider が付け替わって再マウントされても子の API 呼び出しに新しい x-org-id が付く', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    const { rerender } = render(
      <StrictMode>
        <OrgProvider key="a" orgId="org-a">
          <FetchOnMount />
        </OrgProvider>
      </StrictMode>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    fetchMock.mockClear();

    // key を変えて旧 Provider をアンマウント → 新 Provider をマウントする（ページ遷移相当）
    rerender(
      <StrictMode>
        <OrgProvider key="b" orgId="org-b">
          <FetchOnMount />
        </OrgProvider>
      </StrictMode>,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentOrgIds(fetchMock).every((id) => id === 'org-b')).toBe(true);
  });
});

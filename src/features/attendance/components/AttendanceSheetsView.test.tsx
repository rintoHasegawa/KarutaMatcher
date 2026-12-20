import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { UserRole } from '@/lib/auth/roles';
import { renderWithAuth } from '@/test-utils/auth';
import type { AttendanceSheetSummary } from '@/types/attendance';

import { AttendanceSheetsView } from './AttendanceSheetsView';

/**
 * 仕様（SPEC_01「出欠」/ SPEC_02 権限表 / Issue #208）:
 * - /o/[orgId]/attendance: 一覧（候補の期間・人数・選手に当たらなかった人数・最終取り込み日時）・登録・削除・最新を取り込む
 * - 閲覧は全メンバー．取り込み直しは editor 以上．登録・削除は master 以上
 * - POST /api/attendance-sheets は { url } を送る．登録済みは 409（メッセージを表示する）
 * - 削除は調整さん側の出欠表を消さない
 */

const ORG_ID = 'test-org-id';

function summary(overrides: Partial<AttendanceSheetSummary> = {}): AttendanceSheetSummary {
  return {
    id: 'sheet-1',
    title: '12月練習日程',
    sourceUrl: 'https://chouseisan.com/s?h=19da15bbf4bc4d458de22b853b266554',
    fetchedAt: '2026-12-18T09:00:00Z',
    firstDate: '2026-12-02',
    lastDate: '2026-12-25',
    choiceCount: 38,
    respondentCount: 26,
    unmatchedCount: 0,
    ...overrides,
  };
}

function okRes(data: unknown, status = 200) {
  return { ok: true, status, json: async () => data };
}

type Handler = (init?: RequestInit) => unknown;

function setupFetch(list: unknown[] = [summary()], handlers: Record<string, Handler> = {}) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(url)}`;
    if (handlers[key]) return Promise.resolve(handlers[key](init));
    if (key === 'GET /api/attendance-sheets') return Promise.resolve(okRes(list));
    return Promise.resolve(okRes({}));
  });
  return fetchMock;
}

function callsOf(method: string, path: string) {
  return (fetch as ReturnType<typeof vi.fn>).mock.calls.filter(
    (c) => String(c[0]) === path && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method,
  );
}

async function renderView(role: UserRole = 'master') {
  renderWithAuth(<AttendanceSheetsView />, { session: { role } });
  await screen.findByRole('heading', { name: '出欠' });
}

function urlInput() {
  return screen.getByLabelText('調整さんの出欠表の URL');
}

describe('AttendanceSheetsView', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('一覧', () => {
    test('出欠表の名前（詳細へのリンク）・期間・候補数・回答者数・最終取り込みを出す', async () => {
      setupFetch();
      await renderView();

      const link = await screen.findByRole('link', { name: '12月練習日程' });
      expect(link).toHaveAttribute('href', `/o/${ORG_ID}/attendance/sheet-1`);
      const item = link.closest('li');
      if (!item) throw new Error('一覧の行が見つかりません');
      expect(item).toHaveTextContent('2026/12/02〜2026/12/25');
      expect(item).toHaveTextContent('候補 38 件');
      expect(item).toHaveTextContent('回答 26 人');
      expect(item).toHaveTextContent('最終取り込み');
      expect(within(item).getByRole('link', { name: '調整さんで開く' })).toHaveAttribute(
        'href',
        'https://chouseisan.com/s?h=19da15bbf4bc4d458de22b853b266554',
      );
    });

    test('選手に当たっていない人数があれば出し，0 なら出さない', async () => {
      setupFetch([summary(), summary({ id: 'sheet-2', title: '1月練習日程', unmatchedCount: 3 })]);
      await renderView();

      const ok = (await screen.findByRole('link', { name: '12月練習日程' })).closest('li');
      const ng = screen.getByRole('link', { name: '1月練習日程' }).closest('li');
      expect(ng).toHaveTextContent(/選手に当たっていない名前が 3 人/);
      expect(ok).not.toHaveTextContent(/選手に当たっていない/);
    });

    test('日付のある候補が無ければ「日付不明」，1 日だけならその日だけ出す', async () => {
      setupFetch([
        summary({ firstDate: null, lastDate: null }),
        summary({ id: 'sheet-2', title: '1日だけ', firstDate: '2026-12-02', lastDate: '2026-12-02' }),
      ]);
      await renderView();

      expect((await screen.findByRole('link', { name: '12月練習日程' })).closest('li')).toHaveTextContent('日付不明');
      const single = screen.getByRole('link', { name: '1日だけ' }).closest('li');
      expect(single).toHaveTextContent('2026/12/02');
      expect(single).not.toHaveTextContent('〜');
    });

    test('出欠表が無ければその旨を出す', async () => {
      setupFetch([]);
      await renderView();

      expect(await screen.findByText('登録されている出欠表はありません。')).toBeInTheDocument();
    });

    test('一覧の取得に失敗したらエラーを出す', async () => {
      (fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
      await renderView();

      expect(await screen.findByText('出欠表の取得に失敗しました')).toBeInTheDocument();
    });
  });

  describe('ロールごとの操作', () => {
    test.each(['admin', 'master'] as const)('%s は登録・取り込み直し・削除ができる', async (role) => {
      setupFetch();
      await renderView(role);
      await screen.findByRole('link', { name: '12月練習日程' });

      expect(urlInput()).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '最新を取り込む' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '削除' })).toBeInTheDocument();
    });

    test('editor は取り込み直しだけできる（登録・削除は出さない）', async () => {
      setupFetch();
      await renderView('editor');
      await screen.findByRole('link', { name: '12月練習日程' });

      expect(screen.queryByLabelText('調整さんの出欠表の URL')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '最新を取り込む' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '削除' })).not.toBeInTheDocument();
    });

    test('viewer は見るだけ（登録・取り込み直し・削除を出さない）', async () => {
      setupFetch();
      await renderView('viewer');
      await screen.findByRole('link', { name: '12月練習日程' });

      expect(screen.queryByLabelText('調整さんの出欠表の URL')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '最新を取り込む' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '削除' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: '調整さんで開く' })).toBeInTheDocument();
    });
  });

  describe('登録', () => {
    const URL = 'https://chouseisan.com/s?h=19da15bbf4bc4d458de22b853b266554';

    test('URL が空なら登録ボタンを押せない', async () => {
      setupFetch([]);
      await renderView();

      expect(screen.getByRole('button', { name: '登録して取り込む' })).toBeDisabled();
    });

    test('URL を入れて登録すると { url } を POST し，成功したら入力を空にして一覧を取り直す', async () => {
      setupFetch([], { 'POST /api/attendance-sheets': () => okRes(summary(), 201) });
      const user = userEvent.setup();
      await renderView();

      await user.type(urlInput(), URL);
      await user.click(screen.getByRole('button', { name: '登録して取り込む' }));

      await waitFor(() => expect(callsOf('POST', '/api/attendance-sheets')).toHaveLength(1));
      const body = JSON.parse(String((callsOf('POST', '/api/attendance-sheets')[0][1] as RequestInit).body));
      expect(body).toEqual({ url: URL });
      await waitFor(() => expect(urlInput()).toHaveValue(''));
      await waitFor(() => expect(callsOf('GET', '/api/attendance-sheets').length).toBeGreaterThanOrEqual(2));
    });

    test('登録済み（409）なら API のメッセージを出し，入力を残す', async () => {
      setupFetch([], {
        'POST /api/attendance-sheets': () => ({
          ok: false,
          status: 409,
          json: async () => ({ error: 'この出欠表は登録済みです' }),
        }),
      });
      const user = userEvent.setup();
      await renderView();

      await user.type(urlInput(), URL);
      await user.click(screen.getByRole('button', { name: '登録して取り込む' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('この出欠表は登録済みです');
      expect(urlInput()).toHaveValue(URL);
    });

    test('通信エラーなら通信エラーの定型文を出す', async () => {
      setupFetch([], { 'POST /api/attendance-sheets': () => Promise.reject(new TypeError('network')) });
      const user = userEvent.setup();
      await renderView();

      await user.type(urlInput(), URL);
      await user.click(screen.getByRole('button', { name: '登録して取り込む' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('サーバーに接続できませんでした');
    });
  });

  describe('最新を取り込む・削除', () => {
    test('最新を取り込むと /refresh を POST する', async () => {
      setupFetch();
      const user = userEvent.setup();
      await renderView('editor');

      await user.click(await screen.findByRole('button', { name: '最新を取り込む' }));

      await waitFor(() => expect(callsOf('POST', '/api/attendance-sheets/sheet-1/refresh')).toHaveLength(1));
    });

    test('削除は確認ダイアログで「調整さんの出欠表は消えない」旨を示し，確定すると DELETE する', async () => {
      setupFetch();
      const user = userEvent.setup();
      await renderView('master');

      await user.click(await screen.findByRole('button', { name: '削除' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('12月練習日程');
      expect(dialog).toHaveTextContent('調整さんの出欠表は消えません');
      expect(callsOf('DELETE', '/api/attendance-sheets/sheet-1')).toHaveLength(0);

      await user.click(within(dialog).getByRole('button', { name: '削除' }));

      await waitFor(() => expect(callsOf('DELETE', '/api/attendance-sheets/sheet-1')).toHaveLength(1));
    });

    test('削除をキャンセルすると DELETE しない', async () => {
      setupFetch();
      const user = userEvent.setup();
      await renderView('master');

      await user.click(await screen.findByRole('button', { name: '削除' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'キャンセル' }));

      expect(callsOf('DELETE', '/api/attendance-sheets/sheet-1')).toHaveLength(0);
    });
  });
  describe('アプリの出欠表（Issue #274）', () => {
    const appSummary = (overrides: Partial<AttendanceSheetSummary> = {}) =>
      summary({ id: 'app-1', title: '2027年1月の練習', source: 'app', sourceUrl: null, ...overrides });

    test('一覧のアプリの出欠表には「調整さんで開く」「最新を取り込む」・最終取り込みを出さない', async () => {
      setupFetch([appSummary()]);
      await renderView('admin');

      const item = (await screen.findByRole('link', { name: '2027年1月の練習' })).closest('li');
      if (!item) throw new Error('一覧の行が見つかりません');
      expect(within(item).queryByRole('link', { name: '調整さんで開く' })).not.toBeInTheDocument();
      expect(within(item).queryByRole('button', { name: '最新を取り込む' })).not.toBeInTheDocument();
      expect(item).not.toHaveTextContent('最終取り込み');
      expect(within(item).getByRole('button', { name: '削除' })).toBeInTheDocument();
    });

    test('調整さんとアプリの出欠表が並ぶときは，調整さんの出欠表にだけ取り込みの操作を出す', async () => {
      setupFetch([summary(), appSummary()]);
      await renderView('editor');

      await screen.findByRole('link', { name: '2027年1月の練習' });
      expect(screen.getAllByRole('link', { name: '調整さんで開く' })).toHaveLength(1);
      expect(screen.getAllByRole('button', { name: '最新を取り込む' })).toHaveLength(1);
    });

    test.each(['admin', 'master'] as const)('%s には「アプリで出欠表を作る」を出す', async (role) => {
      setupFetch([]);
      await renderView(role);

      expect(screen.getByRole('button', { name: 'アプリで出欠表を作る' })).toBeInTheDocument();
    });

    test.each(['editor', 'viewer'] as const)('%s には「アプリで出欠表を作る」を出さない', async (role) => {
      setupFetch([]);
      await renderView(role);

      expect(screen.queryByRole('button', { name: 'アプリで出欠表を作る' })).not.toBeInTheDocument();
    });

    test('作ると { source: "app", title, choices } を POST し，成功したらフォームを閉じて一覧を取り直す', async () => {
      setupFetch([], { 'POST /api/attendance-sheets': () => okRes(appSummary(), 201) });
      const user = userEvent.setup();
      await renderView('master');

      await user.click(screen.getByRole('button', { name: 'アプリで出欠表を作る' }));
      fireEvent.change(screen.getByLabelText('月'), { target: { value: '2027-01' } });
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      await user.type(screen.getByLabelText('候補 1 の時間帯'), '18:00-21:00');
      await user.click(screen.getByRole('button', { name: '作成して回答用 URL を発行' }));

      await waitFor(() => expect(callsOf('POST', '/api/attendance-sheets')).toHaveLength(1));
      const body = JSON.parse(String((callsOf('POST', '/api/attendance-sheets')[0][1] as RequestInit).body));
      expect(body).toEqual({
        source: 'app',
        title: '2027年1月の練習',
        choices: [{ id: null, date: '2027-01-01', timeLabel: '18:00-21:00' }],
      });
      await waitFor(() => expect(screen.queryByLabelText('月')).not.toBeInTheDocument());
      await waitFor(() => expect(callsOf('GET', '/api/attendance-sheets').length).toBeGreaterThanOrEqual(2));
    });

    test('作成に失敗したら API のメッセージを出し，フォームを残す', async () => {
      setupFetch([], {
        'POST /api/attendance-sheets': () => ({
          ok: false,
          status: 400,
          json: async () => ({ error: '同じ日付・時間帯の候補が重なっています' }),
        }),
      });
      const user = userEvent.setup();
      await renderView('master');

      await user.click(screen.getByRole('button', { name: 'アプリで出欠表を作る' }));
      await user.click(screen.getByRole('button', { name: '候補を追加' }));
      await user.click(screen.getByRole('button', { name: '作成して回答用 URL を発行' }));

      expect(await screen.findByText('同じ日付・時間帯の候補が重なっています')).toBeInTheDocument();
      expect(screen.getByLabelText('月')).toBeInTheDocument();
    });

    test('キャンセルするとフォームを閉じる', async () => {
      setupFetch([]);
      const user = userEvent.setup();
      await renderView('master');

      await user.click(screen.getByRole('button', { name: 'アプリで出欠表を作る' }));
      await user.click(screen.getByRole('button', { name: 'キャンセル' }));

      expect(screen.queryByLabelText('月')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'アプリで出欠表を作る' })).toBeInTheDocument();
    });

    test('アプリの出欠表の削除は，回答も消え回答用 URL も使えなくなる旨を確認する', async () => {
      setupFetch([appSummary()]);
      const user = userEvent.setup();
      await renderView('master');

      await user.click(await screen.findByRole('button', { name: '削除' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('2027年1月の練習');
      expect(dialog).toHaveTextContent('回答');
      expect(dialog).toHaveTextContent('回答用 URL も使えなくなります');
      expect(dialog).not.toHaveTextContent('調整さん');

      await user.click(within(dialog).getByRole('button', { name: '削除' }));
      await waitFor(() => expect(callsOf('DELETE', '/api/attendance-sheets/app-1')).toHaveLength(1));
    });
  });
});

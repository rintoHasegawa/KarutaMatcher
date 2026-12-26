import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { UserRole } from '@/lib/auth/roles';
import { renderWithAuth } from '@/test-utils/auth';
import { grayTextShade } from '@/test-utils/gray-shade';
import type { AttendanceResponse, AttendanceSheetDetail } from '@/types/attendance';

import { AttendanceSheetView } from './AttendanceSheetView';

/**
 * 仕様（SPEC_01「出欠」/ SPEC_02 権限表 / Issue #208）:
 * - /o/[orgId]/attendance/[id]: 候補 × 回答者の ○△× 表，候補ごとの ○・△ の人数，コメント，選手に当たらなかった名前の警告
 * - 警告は 2 種類に分けて出す
 *   - 一致する選手がいない: 「選手として登録」の導線（editor 以上に表示）と，調整さん側の名前をアプリの選手名と同じに直す案内
 *   - 同じ名前の選手が複数いる: 「同じ名前の選手が複数います」と警告し，区別できる名前に直すよう案内する（「選手として登録」は出さない）
 *   - 手で選手を選ぶ機能は作らない．選手でない人も警告に出続ける（警告を消す設定は持たない）
 * - 選手として登録: /o/[orgId]/players/new?fromAttendance=1&returnTo=<戻り先>（名前は押したときに sessionStorage で渡す）
 * - 最新を取り込む（取り込み直し）は editor 以上．閲覧は全メンバー
 * - 「日付不明」の候補は日付を読み取れなかった候補
 */

const ORG_ID = 'test-org-id';
const SHEET_ID = 'sheet-1';

function response(overrides: Partial<AttendanceResponse>): AttendanceResponse {
  return {
    id: crypto.randomUUID(),
    name: '名前',
    comment: null,
    answers: [0, 0, 0],
    playerId: null,
    status: 'matched',
    ...overrides,
  };
}

function detail(overrides: Partial<AttendanceSheetDetail> = {}): AttendanceSheetDetail {
  return {
    id: SHEET_ID,
    title: '12月練習日程',
    sourceUrl: 'https://chouseisan.com/s?h=19da15bbf4bc4d458de22b853b266554',
    fetchedAt: '2026-12-18T09:00:00Z',
    choices: [
      { id: 'c1', position: 0, label: '12/2(水) 18:00-19:30', date: '2026-12-02', timeLabel: '18:00-19:30' },
      { id: 'c2', position: 1, label: '12/2(水) 19:30-21:00', date: '2026-12-02', timeLabel: '19:30-21:00' },
      { id: 'c3', position: 2, label: '未定の日', date: null, timeLabel: null },
    ],
    responses: [
      response({ id: 'r1', name: '山田太郎', answers: [1, 2, 3], playerId: 'p1', status: 'matched', comment: '遅れます' }),
      response({ id: 'r2', name: '佐藤花子', answers: [1, 1, 0], playerId: 'p2', status: 'matched' }),
      response({ id: 'r3', name: '田中 一郎', answers: [2, 3, 0], status: 'unmatched' }),
      response({ id: 'r4', name: '鈴木次郎', answers: [3, 1, 0], status: 'ambiguous' }),
    ],
    ...overrides,
  };
}

function okRes(data: unknown) {
  return { ok: true, status: 200, json: async () => data };
}

function setupFetch(data: unknown = detail(), refreshResponse: unknown = okRes({})) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const path = String(url);
    if (path === `/api/attendance-sheets/${SHEET_ID}/refresh` && init?.method === 'POST') {
      return Promise.resolve(refreshResponse);
    }
    if (path === `/api/attendance-sheets/${SHEET_ID}`) return Promise.resolve(okRes(data));
    return Promise.resolve(okRes([]));
  });
  return fetchMock;
}

async function renderView(role: UserRole = 'editor') {
  renderWithAuth(<AttendanceSheetView sheetId={SHEET_ID} />, { session: { role } });
  await screen.findByRole('heading', { name: '12月練習日程' });
}

function registerLinks() {
  return screen.queryAllByRole('link').filter((a) => a.getAttribute('href')?.includes('/players/new'));
}

describe('AttendanceSheetView', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('出欠表', () => {
    test('候補 × 回答者の表に ○△×－ を出し，候補ごとの ○・△ の人数を出す', async () => {
      setupFetch();
      await renderView();

      const table = screen.getByRole('table');
      const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent);
      expect(headers).toEqual(expect.arrayContaining(['山田太郎', '佐藤花子', '田中 一郎', '鈴木次郎']));

      const row1 = within(table).getByRole('row', { name: /12\/2\(水\) 18:00-19:30/ });
      const cells1 = within(row1).getAllByRole('cell').map((c) => c.textContent);
      // ○ の人数・△ の人数・各回答者（山田・佐藤・田中・鈴木）
      expect(cells1).toEqual(['2', '1', '○', '○', '△', '×']);

      const row2 = within(table).getByRole('row', { name: /12\/2\(水\) 19:30-21:00/ });
      expect(within(row2).getAllByRole('cell').map((c) => c.textContent)).toEqual(['2', '1', '△', '○', '×', '○']);
    });

    test('×（不参加）は読める濃さで，未回答の「－」より濃い（SPEC_01「配色」）', async () => {
      setupFetch(detail({ responses: [response({ name: '山田太郎', answers: [1, 3, 0] })] }));
      await renderView();

      const no = screen.getByRole('cell', { name: '×' });
      const none = screen.getByRole('cell', { name: '－' });
      expect(grayTextShade(no)).toBeGreaterThanOrEqual(500);
      expect(grayTextShade(no)).toBeGreaterThan(grayTextShade(none));
    });

    test('日付を読み取れなかった候補に「日付不明」を付ける', async () => {
      setupFetch();
      await renderView();

      const row = screen.getByRole('row', { name: /未定の日/ });
      expect(row).toHaveTextContent('日付不明');
      expect(screen.getByRole('row', { name: /18:00-19:30/ })).not.toHaveTextContent('日付不明');
    });

    test('コメントを回答者の名前とともに出す', async () => {
      setupFetch();
      await renderView();

      expect(screen.getByRole('heading', { name: 'コメント' })).toBeInTheDocument();
      expect(screen.getByText('遅れます')).toBeInTheDocument();
    });

    test('調整さんで開くリンクと最終取り込み日時を出す', async () => {
      setupFetch();
      await renderView();

      expect(screen.getByRole('link', { name: '調整さんで開く' })).toHaveAttribute(
        'href',
        'https://chouseisan.com/s?h=19da15bbf4bc4d458de22b853b266554',
      );
      expect(screen.getByText(/最終取り込み/)).toBeInTheDocument();
    });

    test('取得に失敗したらエラーを出す', async () => {
      (fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
      renderWithAuth(<AttendanceSheetView sheetId={SHEET_ID} />);

      expect(await screen.findByText('出欠表の取得に失敗しました')).toBeInTheDocument();
    });
  });

  describe('一致する選手がいない名前の警告', () => {
    test('名前を挙げ，調整さんの名前をアプリの選手名と同じに直す案内を出す', async () => {
      setupFetch();
      await renderView();

      expect(screen.getByText(/一致する選手がいない名前があります/)).toHaveTextContent('田中 一郎');
      expect(screen.getByText(/一致する選手がいない名前があります/)).not.toHaveTextContent('鈴木次郎');
      expect(screen.getByText(/調整さんで名前をアプリの選手名と同じに直して/)).toBeInTheDocument();
    });

    test.each(['admin', 'master', 'editor'] as const)(
      '%s には「選手として登録」のリンクを出し，名前と戻り先（この出欠表）を渡す',
      async (role) => {
        setupFetch();
        await renderView(role);

        const link = screen.getByRole('link', { name: '田中 一郎 を選手として登録' });
        const href = new URL(link.getAttribute('href') ?? '', 'http://localhost');
        expect(href.pathname).toBe(`/o/${ORG_ID}/players/new`);
        // 名前は URL に入れず，押したときに sessionStorage で渡す（Issue #402）
        expect(Object.fromEntries(href.searchParams)).toEqual({
          fromAttendance: '1',
          returnTo: `/o/${ORG_ID}/attendance/${SHEET_ID}`,
        });
        sessionStorage.clear();
        await userEvent.setup().click(link);
        expect(sessionStorage.getItem('attendanceRegisterName')).toBe('田中 一郎');
        sessionStorage.clear();
        // 登録の導線は一致しない名前の分だけ（同姓同名・照合済みの名前には出さない）
        expect(registerLinks()).toHaveLength(1);
      },
    );

    test('viewer には警告と直し方だけ出し，「選手として登録」は出さない', async () => {
      setupFetch();
      await renderView('viewer');

      expect(screen.getByText(/一致する選手がいない名前があります/)).toBeInTheDocument();
      expect(screen.getByText(/調整さんで名前をアプリの選手名と同じに直して/)).toBeInTheDocument();
      expect(registerLinks()).toHaveLength(0);
      expect(screen.queryByText(/選手として登録/)).not.toBeInTheDocument();
    });

    test('一致しない名前が無ければ警告を出さない', async () => {
      setupFetch(
        detail({
          responses: [response({ name: '山田太郎', status: 'matched', playerId: 'p1' })],
        }),
      );
      await renderView();

      expect(screen.queryByText(/一致する選手がいない/)).not.toBeInTheDocument();
      expect(screen.queryByText(/同じ名前の選手が複数います/)).not.toBeInTheDocument();
      expect(registerLinks()).toHaveLength(0);
    });
  });

  describe('同じ名前の選手が複数いる名前の警告', () => {
    test('「同じ名前の選手が複数います」と名前を挙げ，区別できる名前に直す案内を出す', async () => {
      setupFetch();
      await renderView();

      const warning = screen.getByText(/同じ名前の選手が複数います/);
      expect(warning).toHaveTextContent('鈴木次郎');
      expect(warning).not.toHaveTextContent('田中 一郎');
      expect(screen.getByText(/区別できる名前/)).toBeInTheDocument();
    });

    test('editor 以上でも同姓同名の名前には「選手として登録」を出さない', async () => {
      setupFetch(detail({ responses: [response({ name: '鈴木次郎', status: 'ambiguous' })] }));
      await renderView('admin');

      expect(screen.getByText(/同じ名前の選手が複数います/)).toBeInTheDocument();
      expect(registerLinks()).toHaveLength(0);
    });
  });

  test('手で選手を選ぶ（名前と選手を対応づける）UI は無い', async () => {
    setupFetch();
    await renderView('admin');

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText(/選手ではない/)).not.toBeInTheDocument();
    expect(screen.queryByText(/対応/)).not.toBeInTheDocument();
  });

  describe('最新を取り込む', () => {
    test('viewer には出さない', async () => {
      setupFetch();
      await renderView('viewer');

      expect(screen.queryByRole('button', { name: '最新を取り込む' })).not.toBeInTheDocument();
    });

    test('editor が押すと取り込み直して表示を取り直す', async () => {
      const fetchMock = setupFetch();
      const user = userEvent.setup();
      await renderView('editor');

      await user.click(screen.getByRole('button', { name: '最新を取り込む' }));

      await waitFor(() =>
        expect(
          fetchMock.mock.calls.filter((c) => String(c[0]) === `/api/attendance-sheets/${SHEET_ID}`).length,
        ).toBeGreaterThanOrEqual(2),
      );
      expect(
        fetchMock.mock.calls.some(
          (c) => String(c[0]) === `/api/attendance-sheets/${SHEET_ID}/refresh` && (c[1] as RequestInit)?.method === 'POST',
        ),
      ).toBe(true);
    });

    test('取り込みに失敗したら API のメッセージを出し，表は消さない', async () => {
      setupFetch(detail(), {
        ok: false,
        status: 502,
        json: async () => ({ error: '調整さんにつながりませんでした。時間をおいて再度お試しください' }),
      });
      const user = userEvent.setup();
      await renderView('editor');

      await user.click(screen.getByRole('button', { name: '最新を取り込む' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('調整さんにつながりませんでした');
      expect(screen.getByRole('table')).toBeInTheDocument();
    });
  });
  describe('アプリの出欠表（Issue #274）', () => {
    const TOKEN = 'C'.repeat(43);

    function appDetail(overrides: Partial<AttendanceSheetDetail> = {}) {
      return detail({
        source: 'app',
        sourceUrl: null,
        answerPath: `/a/${TOKEN}`,
        choices: [
          { id: 'c1', position: 0, label: '12/2(水) 18:00-19:30', date: '2026-12-02', timeLabel: '18:00-19:30' },
          { id: 'c2', position: 1, label: '12/9(水)', date: '2026-12-09', timeLabel: null },
        ],
        responses: [
          response({ id: 'r1', name: '山田太郎', answers: [1, 3], playerId: 'p1', status: 'matched' }),
          response({ id: 'r3', name: '田中 一郎', answers: [2, 0], status: 'unmatched' }),
          response({ id: 'r4', name: '鈴木次郎', answers: [3, 1], status: 'ambiguous' }),
        ],
        ...overrides,
      });
    }

    test('「調整さんで開く」「最新を取り込む」・最終取り込み日時を出さない', async () => {
      setupFetch(appDetail());
      await renderView('admin');

      expect(screen.queryByRole('link', { name: '調整さんで開く' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '最新を取り込む' })).not.toBeInTheDocument();
      expect(screen.queryByText(/最終取り込み/)).not.toBeInTheDocument();
    });

    test('候補 × 回答者の表は調整さんの出欠表と同じく出す', async () => {
      setupFetch(appDetail());
      await renderView('viewer');

      const row = within(screen.getByRole('table')).getByRole('row', { name: /12\/2\(水\) 18:00-19:30/ });
      expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1', '1', '○', '△', '×']);
    });

    test.each(['admin', 'master'] as const)('%s には回答用 URL・作り直し・出欠表の編集・回答の修正を出す', async (role) => {
      setupFetch(appDetail());
      await renderView(role);

      expect(screen.getByLabelText('回答用 URL')).toHaveValue(`${window.location.origin}/a/${TOKEN}`);
      expect(screen.getByRole('button', { name: 'URL を作り直す' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '出欠表を編集' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '回答の修正・削除' })).toBeInTheDocument();
    });

    test('editor には回答用 URL（コピー・開く）だけ出す', async () => {
      setupFetch(appDetail());
      await renderView('editor');

      expect(screen.getByLabelText('回答用 URL')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'コピー' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'URL を作り直す' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '出欠表を編集' })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: '回答の修正・削除' })).not.toBeInTheDocument();
    });

    test('viewer には回答用 URL を出さない（API が null を返す）', async () => {
      setupFetch(appDetail({ answerPath: null }));
      await renderView('viewer');

      expect(screen.queryByLabelText('回答用 URL')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '出欠表を編集' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '回答用 URL を発行' })).not.toBeInTheDocument();
    });

    test('一致しない名前・同姓同名の警告は，調整さんではなく回答の名前を直す案内にする', async () => {
      setupFetch(appDetail());
      await renderView('editor');

      expect(screen.getByText(/一致する選手がいない名前があります/)).toHaveTextContent('田中 一郎');
      expect(screen.getByText(/同じ名前の選手が複数います/)).toHaveTextContent('鈴木次郎');
      expect(screen.queryByText(/調整さん/)).not.toBeInTheDocument();
      expect(screen.queryByText(/「最新を取り込む」/)).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: '田中 一郎 を選手として登録' })).toBeInTheDocument();
    });

    test('master が「URL を作り直す」を確定すると answer-link を POST して表示を取り直す', async () => {
      const fetchMock = setupFetch(appDetail());
      const user = userEvent.setup();
      await renderView('master');

      await user.click(screen.getByRole('button', { name: 'URL を作り直す' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '作り直す' }));

      await waitFor(() =>
        expect(
          fetchMock.mock.calls.some(
            (c) =>
              String(c[0]) === `/api/attendance-sheets/${SHEET_ID}/answer-link` &&
              (c[1] as RequestInit)?.method === 'POST',
          ),
        ).toBe(true),
      );
      await waitFor(() =>
        expect(
          fetchMock.mock.calls.filter((c) => String(c[0]) === `/api/attendance-sheets/${SHEET_ID}`).length,
        ).toBeGreaterThanOrEqual(2),
      );
    });

    test('master が出欠表を編集すると PATCH に { title, choices, expected } を送る', async () => {
      const fetchMock = setupFetch(appDetail());
      const user = userEvent.setup();
      await renderView('master');

      await user.click(screen.getByRole('button', { name: '出欠表を編集' }));
      await user.click(screen.getByRole('button', { name: '候補 2 を削除' }));
      await user.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() =>
        expect(
          fetchMock.mock.calls.some(
            (c) => String(c[0]) === `/api/attendance-sheets/${SHEET_ID}` && (c[1] as RequestInit)?.method === 'PATCH',
          ),
        ).toBe(true),
      );
      const call = fetchMock.mock.calls.find(
        (c) => String(c[0]) === `/api/attendance-sheets/${SHEET_ID}` && (c[1] as RequestInit)?.method === 'PATCH',
      );
      expect(JSON.parse(String((call?.[1] as RequestInit).body))).toEqual({
        title: '12月練習日程',
        choices: [{ id: 'c1', date: '2026-12-02', timeLabel: '18:00-19:30' }],
        // 編集を開いたときの内容（Issue #415）
        expected: {
          title: '12月練習日程',
          choices: [
            { id: 'c1', date: '2026-12-02', timeLabel: '18:00-19:30' },
            { id: 'c2', date: '2026-12-09', timeLabel: null },
          ],
        },
      });
    });

    test('編集中にほかの人が候補を足していたら（409），入力を残して読み直した内容を取り込み，再保存で新しい expected を送る（Issue #415）', async () => {
      const latest = appDetail({
        choices: [
          ...appDetail().choices,
          { id: 'c3', position: 2, label: '12/16(水)', date: '2026-12-16', timeLabel: null },
        ],
      });
      const patches: unknown[] = [];
      (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string, init?: RequestInit) => {
        if (String(url) !== `/api/attendance-sheets/${SHEET_ID}`) return Promise.resolve(okRes([]));
        if (init?.method !== 'PATCH') return Promise.resolve(okRes(patches.length === 0 ? appDetail() : latest));
        patches.push(JSON.parse(String(init.body)));
        return Promise.resolve(
          patches.length === 1
            ? { ok: false, status: 409, json: async () => ({ error: 'ほかの人が先に変更していたため、保存しませんでした' }) }
            : okRes({ success: true }),
        );
      });
      const user = userEvent.setup();
      await renderView('master');

      await user.click(screen.getByRole('button', { name: '出欠表を編集' }));
      await user.type(screen.getByLabelText('候補 2 の時間帯'), '午前');
      await user.click(screen.getByRole('button', { name: '保存' }));

      // 知らせは 1 か所だけに出す
      const alert = await screen.findByText(/ほかの人が先に変更していたため/);
      expect(alert).toHaveTextContent('「12/16(水)」が追加されています');
      expect(screen.getByLabelText('候補 2 の時間帯')).toHaveValue('午前');
      expect(screen.getByLabelText('候補 3 の日付')).toHaveValue('2026-12-16');

      await user.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => expect(screen.queryByLabelText('出欠表の名前')).not.toBeInTheDocument());
      expect(patches[1]).toEqual({
        title: '12月練習日程',
        choices: [
          { id: 'c1', date: '2026-12-02', timeLabel: '18:00-19:30' },
          { id: 'c2', date: '2026-12-09', timeLabel: '午前' },
          { id: 'c3', date: '2026-12-16', timeLabel: null },
        ],
        expected: {
          title: '12月練習日程',
          choices: [
            { id: 'c1', date: '2026-12-02', timeLabel: '18:00-19:30' },
            { id: 'c2', date: '2026-12-09', timeLabel: null },
            { id: 'c3', date: '2026-12-16', timeLabel: null },
          ],
        },
      });
    });

    test('master が回答を削除すると responses/<id> を DELETE する', async () => {
      const fetchMock = setupFetch(appDetail());
      const user = userEvent.setup();
      await renderView('master');

      const section = screen.getByRole('heading', { name: '回答の修正・削除' }).closest('section');
      if (!section) throw new Error('回答の修正・削除の欄が見つかりません');
      await user.click(within(section).getAllByRole('button', { name: '削除' })[0]);
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '削除' }));

      await waitFor(() =>
        expect(
          fetchMock.mock.calls.some(
            (c) =>
              String(c[0]) === `/api/attendance-sheets/${SHEET_ID}/responses/r1` &&
              (c[1] as RequestInit)?.method === 'DELETE',
          ),
        ).toBe(true),
      );
    });

    test('操作に失敗したら API のメッセージを出す', async () => {
      (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
        if (String(url).endsWith('/answer-link')) {
          return Promise.resolve({ ok: false, status: 500, json: async () => ({ error: '回答用 URL の発行に失敗しました' }) });
        }
        if (String(url) === `/api/attendance-sheets/${SHEET_ID}`) return Promise.resolve(okRes(appDetail()));
        return Promise.resolve(okRes([]));
      });
      const user = userEvent.setup();
      await renderView('master');

      await user.click(screen.getByRole('button', { name: 'URL を作り直す' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '作り直す' }));

      expect(await screen.findByText('回答用 URL の発行に失敗しました')).toBeInTheDocument();
    });
  });

  test('調整さんの出欠表には回答用 URL・出欠表の編集を出さない', async () => {
    setupFetch();
    await renderView('admin');

    expect(screen.queryByLabelText('回答用 URL')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '出欠表を編集' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '回答の修正・削除' })).not.toBeInTheDocument();
  });
});

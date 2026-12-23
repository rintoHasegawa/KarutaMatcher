import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { renderWithAuth } from '@/test-utils/auth';
import { createPlayer, createPlayerWithGrade } from '@/test-utils/fixtures/player';
import { emitDbChange } from '@/test-utils/realtime';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

import PlayersPage from './page';

/**
 * 仕様（SPEC_02「マルチテナント」）: ID 指定の削除で対象が 0 件（別の会・既に削除済み等）のときは 404．
 * 一覧側の扱い（ユーザー判断で確定）:
 * - DELETE が成功 または 404 なら一覧を取り直す（404 は別の端末で削除済み等で一覧が古いだけ）
 * - それ以外の失敗は API の error 本文（無ければ PLAYER_MESSAGES.deleteFailed）を role="alert" で表示する
 * - 通信エラーは AUTH_MESSAGES.networkError を表示する
 * - いずれの場合も確認ダイアログは閉じる
 */

const PLAYER = { ...createPlayer({ id: 'p1', name: '山田太郎' }), grade_options: null };
const DELETE_PATH = '/api/players/p1';

type FetchResponse = { ok: boolean; status: number; json: () => Promise<unknown> };

function res(status: number, body: unknown): FetchResponse {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function fetchMock() {
  return fetch as ReturnType<typeof vi.fn>;
}

/** 選手一覧の取得（GET /api/players?...）の回数 */
function listFetchCount() {
  return fetchMock().mock.calls.filter((call) => String(call[0]).startsWith('/api/players?')).length;
}

function deleteCalls() {
  return fetchMock().mock.calls.filter(
    (call) => String(call[0]) === DELETE_PATH && (call[1] as RequestInit | undefined)?.method === 'DELETE',
  );
}

/**
 * 一覧取得と削除の fetch モックを用意する
 * @param deleteResponse - DELETE に対して返す応答を作る関数（throw すると通信エラーを再現する）
 */
function setupFetch(deleteResponse: () => Promise<FetchResponse>) {
  fetchMock().mockImplementation((url: string, init?: RequestInit) => {
    const path = String(url);
    if (path === DELETE_PATH && init?.method === 'DELETE') return deleteResponse();
    if (path.startsWith('/api/players?')) return Promise.resolve(res(200, [PLAYER]));
    if (path === '/api/sort-settings') return Promise.resolve(res(200, {}));
    return Promise.resolve(res(200, []));
  });
}

function dialog() {
  const el = document.querySelector('dialog');
  if (!el) throw new Error('dialog が見つかりません');
  return el;
}

/** 一覧の表示を待ち，選手の削除ボタン → 確認ダイアログの削除を押す */
async function deleteFromList() {
  const user = userEvent.setup();
  renderWithAuth(<PlayersPage />);
  const row = (await screen.findByText('山田太郎')).closest('tr');
  if (!row) throw new Error('行が見つかりません');
  // 初期表示の取得が落ち着いてから回数を数える
  await waitFor(() => expect(listFetchCount()).toBeGreaterThan(0));
  const before = listFetchCount();

  await user.click(within(row).getByRole('button', { name: '削除' }));
  expect(dialog()).toHaveAttribute('open');
  await user.click(within(dialog()).getByRole('button', { name: '削除' }));
  await waitFor(() => expect(deleteCalls()).toHaveLength(1));
  return { before };
}

describe('PlayersPage（選手一覧）の削除', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test('削除が成功すると一覧を取り直し，エラーは表示せずダイアログを閉じる', async () => {
    setupFetch(async () => res(200, { success: true }));

    const { before } = await deleteFromList();

    await waitFor(() => expect(listFetchCount()).toBeGreaterThan(before));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(dialog()).not.toHaveAttribute('open');
  });

  test('削除が 404（別の端末で削除済み等）なら一覧を取り直し，エラーは表示せずダイアログを閉じる', async () => {
    setupFetch(async () => res(404, { error: '選手が見つかりません' }));

    const { before } = await deleteFromList();

    await waitFor(() => expect(listFetchCount()).toBeGreaterThan(before));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(dialog()).not.toHaveAttribute('open');
  });

  test('削除が 500 で API の error 本文があれば，その本文を alert で表示し，一覧は取り直さない', async () => {
    setupFetch(async () => res(500, { error: '削除に失敗しました' }));

    const { before } = await deleteFromList();

    expect(await screen.findByRole('alert')).toHaveTextContent('削除に失敗しました');
    expect(listFetchCount()).toBe(before);
    expect(dialog()).not.toHaveAttribute('open');
  });

  test('削除が 500 で error 本文が無ければ，定型文 deleteFailed を表示する', async () => {
    setupFetch(async () => ({
      ok: false,
      status: 500,
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input');
      },
    }));

    await deleteFromList();

    expect(await screen.findByRole('alert')).toHaveTextContent(PLAYER_MESSAGES.deleteFailed);
    expect(dialog()).not.toHaveAttribute('open');
  });

  test('通信エラーなら networkError を表示し，ダイアログを閉じる', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setupFetch(async () => {
      throw new TypeError('Failed to fetch');
    });

    const { before } = await deleteFromList();

    expect(await screen.findByRole('alert')).toHaveTextContent(AUTH_MESSAGES.networkError);
    expect(listFetchCount()).toBe(before);
    expect(dialog()).not.toHaveAttribute('open');
  });

  test('失敗の表示は次の削除が成功すると消える', async () => {
    let call = 0;
    setupFetch(async () => {
      call += 1;
      return call === 1 ? res(500, { error: '削除に失敗しました' }) : res(200, { success: true });
    });
    const user = userEvent.setup();

    await deleteFromList();
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    const row = screen.getByText('山田太郎').closest('tr');
    if (!row) throw new Error('行が見つかりません');
    await user.click(within(row).getByRole('button', { name: '削除' }));
    await user.click(within(dialog()).getByRole('button', { name: '削除' }));

    await waitFor(() => expect(deleteCalls()).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});

/**
 * 仕様（Issue #251）: 0 件のときの文言
 * - 既定の表示（キーワードなし・アクティブのみ）で 0 件 → 「選手が登録されていません」
 * - キーワードあり，またはアクティブ以外の絞り込みで 0 件 → 「条件に一致する選手がいません」
 * - 空白だけのキーワード（半角・全角）は検索なしとして扱う
 * 割り切り: 選手 0 人の会で「すべて」等を選ぶと「条件に一致する選手がいません」
 */
describe('PlayersPage（選手一覧）の 0 件表示', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    // 一覧は常に 0 件を返す
    fetchMock().mockImplementation((url: string) => {
      const path = String(url);
      if (path.startsWith('/api/players?')) return Promise.resolve(res(200, []));
      if (path === '/api/sort-settings') return Promise.resolve(res(200, {}));
      return Promise.resolve(res(200, []));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function searchInput() {
    return document.getElementById('search') as HTMLInputElement;
  }

  function activeFilterSelect() {
    return document.getElementById('active-filter') as HTMLSelectElement;
  }

  /** 一覧の取得が終わり 0 件の文言が出るまで待つ（直前の文言が残らないよう読み込みの完了を待つ） */
  async function settle() {
    await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument());
  }

  test('既定の表示で 0 件なら「選手が登録されていません」', async () => {
    renderWithAuth(<PlayersPage />);

    expect(await screen.findByText(PLAYER_MESSAGES.empty)).toBeInTheDocument();
    expect(screen.queryByText(PLAYER_MESSAGES.noMatch)).not.toBeInTheDocument();
  });

  test('キーワードで検索して 0 件なら「条件に一致する選手がいません」', async () => {
    const user = userEvent.setup();
    renderWithAuth(<PlayersPage />);
    await screen.findByText(PLAYER_MESSAGES.empty);

    await user.type(searchInput(), 'zzzz');
    await settle();

    expect(await screen.findByText(PLAYER_MESSAGES.noMatch)).toBeInTheDocument();
    expect(screen.queryByText(PLAYER_MESSAGES.empty)).not.toBeInTheDocument();
  });

  test.each([
    ['半角スペースだけ', '   '],
    ['全角スペースだけ', '\u3000\u3000'],
  ])('キーワードが空白だけ（%s）なら検索なしとして「選手が登録されていません」', async (_label, keyword) => {
    const user = userEvent.setup();
    renderWithAuth(<PlayersPage />);
    await screen.findByText(PLAYER_MESSAGES.empty);

    await user.type(searchInput(), keyword);
    expect(searchInput()).toHaveValue(keyword);
    await settle();

    expect(screen.getByText(PLAYER_MESSAGES.empty)).toBeInTheDocument();
    expect(screen.queryByText(PLAYER_MESSAGES.noMatch)).not.toBeInTheDocument();
  });

  test('前後に空白のあるキーワードで 0 件なら「条件に一致する選手がいません」', async () => {
    const user = userEvent.setup();
    renderWithAuth(<PlayersPage />);
    await screen.findByText(PLAYER_MESSAGES.empty);

    await user.type(searchInput(), '\u3000やまだ ');
    await settle();

    expect(await screen.findByText(PLAYER_MESSAGES.noMatch)).toBeInTheDocument();
  });

  test.each([
    ['非アクティブ', 'inactive'],
    ['すべて', 'all'],
  ])('アクティブ以外（%s）の絞り込みで 0 件なら「条件に一致する選手がいません」', async (_label, value) => {
    const user = userEvent.setup();
    renderWithAuth(<PlayersPage />);
    await screen.findByText(PLAYER_MESSAGES.empty);

    await user.selectOptions(activeFilterSelect(), value);
    await settle();

    expect(await screen.findByText(PLAYER_MESSAGES.noMatch)).toBeInTheDocument();
    expect(screen.queryByText(PLAYER_MESSAGES.empty)).not.toBeInTheDocument();
  });

  test('キーワードを消して既定の表示に戻すと「選手が登録されていません」に戻る', async () => {
    const user = userEvent.setup();
    renderWithAuth(<PlayersPage />);
    await screen.findByText(PLAYER_MESSAGES.empty);

    await user.type(searchInput(), 'zz');
    expect(await screen.findByText(PLAYER_MESSAGES.noMatch)).toBeInTheDocument();

    await user.clear(searchInput());
    await settle();

    expect(await screen.findByText(PLAYER_MESSAGES.empty)).toBeInTheDocument();
    expect(screen.queryByText(PLAYER_MESSAGES.noMatch)).not.toBeInTheDocument();
  });

  test('アクティブに戻すと「選手が登録されていません」に戻る', async () => {
    const user = userEvent.setup();
    renderWithAuth(<PlayersPage />);
    await screen.findByText(PLAYER_MESSAGES.empty);

    await user.selectOptions(activeFilterSelect(), 'all');
    expect(await screen.findByText(PLAYER_MESSAGES.noMatch)).toBeInTheDocument();

    await user.selectOptions(activeFilterSelect(), 'active');
    await settle();

    expect(await screen.findByText(PLAYER_MESSAGES.empty)).toBeInTheDocument();
  });
});

/**
 * 仕様（Issue #326）: 見出しでの並べ替え・絞り込み
 * - 見出しを押すまでは設定のソート順（後から取得されても反映する）．押した後は押した列が優先
 * - 並び順・絞り込みは，一覧の取り直しや「読み込み中...」を挟んでも保つ
 * - 見出しの操作では一覧の API を呼ばない
 */
describe('PlayersPage（選手一覧）の並べ替え・列の絞り込み', () => {
  // 読みの昇順（API から受け取る順）
  const PLAYERS = [
    createPlayerWithGrade({ id: 'a', name: '選手ア', name_kana: 'あ', rank: 'B' }),
    createPlayerWithGrade({ id: 'i', name: '選手イ', name_kana: 'い', rank: 'C' }),
    createPlayerWithGrade({ id: 'u', name: '選手ウ', name_kana: 'う', rank: 'A' }),
  ];
  const ADDED = createPlayerWithGrade({ id: 'e', name: '選手エ', name_kana: 'え', rank: 'A' });

  let listResponse: () => Promise<FetchResponse>;
  let sortSettingsResponse: () => Promise<FetchResponse>;

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    listResponse = async () => res(200, PLAYERS);
    sortSettingsResponse = async () => res(200, {});
    fetchMock().mockImplementation((url: string) => {
      const path = String(url);
      if (path.startsWith('/api/players?')) return listResponse();
      if (path === '/api/sort-settings') return sortSettingsResponse();
      return Promise.resolve(res(200, []));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** 後から応答を返せる fetch の応答を作る */
  function deferred() {
    let release!: (response: FetchResponse) => void;
    const promise = new Promise<FetchResponse>((resolve) => {
      release = resolve;
    });
    return { promise, release: (response: FetchResponse) => act(async () => release(response)) };
  }

  function shownNames() {
    return within(screen.getByRole('table'))
      .queryAllByText(/^選手/)
      .map((el) => el.textContent);
  }

  /** 級の降順にし，A級・C級で絞り込む */
  async function sortAndFilterByRank(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: '級' }));
    await user.click(screen.getByRole('button', { name: '級' }));
    await user.click(screen.getByRole('button', { name: '級で絞り込む' }));
    const panel = screen.getByRole('group', { name: '級の絞り込み' });
    await user.click(within(panel).getByRole('checkbox', { name: 'A級' }));
    await user.click(within(panel).getByRole('checkbox', { name: 'C級' }));
    expect(shownNames()).toEqual(['選手イ', '選手ウ']);
  }

  test('設定のソート順が一覧より後に取得されても，見出しを押す前なら並びに反映する', async () => {
    const settings = deferred();
    sortSettingsResponse = () => settings.promise;
    renderWithAuth(<PlayersPage />);
    await screen.findByText('選手ア');
    expect(shownNames()).toEqual(['選手ア', '選手イ', '選手ウ']);

    await settings.release(res(200, { sortOrder: ['rank', 'name', 'grade'] }));

    expect(shownNames()).toEqual(['選手ウ', '選手ア', '選手イ']);
    expect(screen.getByRole('columnheader', { name: '級' })).toHaveAttribute('aria-sort', 'ascending');
  });

  test('見出しを押した後に設定のソート順が届いても，押した列の並びのまま変えない', async () => {
    const user = userEvent.setup();
    const settings = deferred();
    sortSettingsResponse = () => settings.promise;
    renderWithAuth(<PlayersPage />);
    await screen.findByText('選手ア');
    await user.click(screen.getByRole('button', { name: '名前' }));

    await settings.release(res(200, { sortOrder: ['rank', 'name', 'grade'] }));

    expect(shownNames()).toEqual(['選手ウ', '選手イ', '選手ア']);
    expect(screen.getByRole('columnheader', { name: '名前' })).toHaveAttribute('aria-sort', 'descending');
  });

  test('見出しでの並べ替え・絞り込みでは一覧を取り直さない', async () => {
    const user = userEvent.setup();
    renderWithAuth(<PlayersPage />);
    await screen.findByText('選手ア');
    const before = listFetchCount();

    await sortAndFilterByRank(user);
    await user.click(screen.getByRole('button', { name: '列の絞り込みをすべて解除' }));

    expect(shownNames()).toEqual(['選手イ', '選手ア', '選手ウ']);
    expect(listFetchCount()).toBe(before);
  });

  test('「読み込み中...」を挟んでも並び順と絞り込みを保つ', async () => {
    const user = userEvent.setup();
    renderWithAuth(<PlayersPage />);
    await screen.findByText('選手ア');
    await sortAndFilterByRank(user);

    const list = deferred();
    listResponse = () => list.promise;
    await user.selectOptions(screen.getByRole('combobox'), 'all');
    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    await list.release(res(200, [...PLAYERS, ADDED]));

    expect(shownNames()).toEqual(['選手イ', '選手ウ', '選手エ']);
    expect(screen.getByRole('columnheader', { name: '級' })).toHaveAttribute('aria-sort', 'descending');
    expect(screen.getByRole('button', { name: '級で絞り込む（2件選択中）' })).toBeInTheDocument();
  });

  test('他の人の変更で一覧を取り直しても並び順と絞り込みを保つ', async () => {
    const user = userEvent.setup();
    renderWithAuth(<PlayersPage />);
    await screen.findByText('選手ア');
    await sortAndFilterByRank(user);

    listResponse = async () => res(200, [...PLAYERS, ADDED]);
    emitDbChange('players');

    await screen.findByText('選手エ');
    expect(shownNames()).toEqual(['選手イ', '選手ウ', '選手エ']);
  });
});

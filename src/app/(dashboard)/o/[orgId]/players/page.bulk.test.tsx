import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import type { PlayerWithGrade } from '@/features/player-management/hooks/use-players';
import { renderWithAuth } from '@/test-utils/auth';
import { createPlayerWithGrade } from '@/test-utils/fixtures/player';
import { emitDbChange } from '@/test-utils/realtime';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

import PlayersPage from './page';

const BULK_PATH = '/api/players/bulk';
const A = createPlayerWithGrade({ id: 'a', name: '選手ア', name_kana: 'あ', rank: 'B' });
const I = createPlayerWithGrade({ id: 'i', name: '選手イ', name_kana: 'い', rank: 'C' });
const U = createPlayerWithGrade({ id: 'u', name: '選手ウ', name_kana: 'う', rank: 'A' });

let players: PlayerWithGrade[];
let listResponse: () => Promise<Response>;
let bulkResponse: () => Promise<Response>;

beforeEach(() => {
  router.push.mockClear();
  players = [A, I, U];
  listResponse = async () => Response.json(players);
  bulkResponse = async () => Response.json({ updated: 1 });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === BULK_PATH) return bulkResponse();
      if (url.startsWith('/api/players?')) {
        const search = new URLSearchParams(url.split('?')[1]).get('search');
        if (search) return Response.json(players.filter((p) => p.name.includes(search)));
        return listResponse();
      }
      if (url === '/api/sort-settings') return Response.json({});
      return Response.json([]);
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function calls(prefix: string) {
  return vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith(prefix));
}

function sentBody(index = 0) {
  return JSON.parse(String(calls(BULK_PATH)[index][1]?.body));
}

async function open(role: 'editor' | 'viewer' = 'editor') {
  renderWithAuth(<PlayersPage />, { session: { role } });
  await screen.findByText('選手ア');
  return userEvent.setup();
}

const checkbox = (name: string) => screen.getByRole('checkbox', { name: `${name} を選択` });
const allCheckbox = () => screen.getByRole('checkbox', { name: '表示中の全員を選択' }) as HTMLInputElement;
const actions = () => screen.queryByRole('group', { name: '選んだ選手の操作' });
const actionButton = (name: string) => within(actions()!).getByRole('button', { name });

function openDialog() {
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
  if (!dialog) throw new Error('開いているダイアログがありません');
  return within(dialog);
}

/** 仕様: 行のチェックと見出しの全選択で選び，確認ダイアログの後にまとめて切り替える */
describe('PlayersPage: 一括切り替え', () => {
  test('選ぶまで操作を出さず，選んだ人数を示す．解除すると消える', async () => {
    const user = await open();
    expect(actions()).not.toBeInTheDocument();

    await user.click(checkbox('選手ア'));
    await user.click(checkbox('選手イ'));
    expect(actions()).toHaveTextContent('2 人を選択中');

    await user.click(checkbox('選手イ'));
    expect(actions()).toHaveTextContent('1 人を選択中');

    await user.click(actionButton('選択を解除'));
    expect(actions()).not.toBeInTheDocument();
    expect(checkbox('選手ア')).not.toBeChecked();
  });

  test('見出しのチェックで全員を選び，もう一度押すと全員を外す', async () => {
    const user = await open();

    await user.click(checkbox('選手ア'));
    expect(allCheckbox()).not.toBeChecked();
    expect(allCheckbox().indeterminate).toBe(true);

    await user.click(allCheckbox());
    expect(actions()).toHaveTextContent('3 人を選択中');
    expect(allCheckbox()).toBeChecked();
    expect(allCheckbox().indeterminate).toBe(false);

    await user.click(allCheckbox());
    expect(actions()).not.toBeInTheDocument();
  });

  test('列の絞り込みで見えなくなった選手は選択から外れ，再び見えても戻らない', async () => {
    const user = await open();
    await user.click(allCheckbox());

    await user.click(screen.getByRole('button', { name: '級で絞り込む' }));
    await user.click(within(screen.getByRole('group', { name: '級の絞り込み' })).getByRole('checkbox', { name: 'A級' }));
    expect(actions()).toHaveTextContent('1 人を選択中');

    await user.click(screen.getByRole('button', { name: '列の絞り込みをすべて解除' }));
    expect(checkbox('選手ア')).not.toBeChecked();
    expect(checkbox('選手ウ')).toBeChecked();
    expect(actions()).toHaveTextContent('1 人を選択中');
  });

  test('検索で見えなくなった選手は選択から外れ，再び見えても戻らない', async () => {
    const user = await open();
    await user.click(allCheckbox());
    const search = document.getElementById('search') as HTMLInputElement;

    await user.type(search, 'ウ');
    await waitFor(() => expect(actions()).toHaveTextContent('1 人を選択中'));

    await user.clear(search);
    await screen.findByText('選手ア');
    expect(checkbox('選手ア')).not.toBeChecked();
    expect(checkbox('選手ウ')).toBeChecked();
  });

  test('全選択は，絞り込んで見えている選手だけを選ぶ', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: '級で絞り込む' }));
    await user.click(within(screen.getByRole('group', { name: '級の絞り込み' })).getByRole('checkbox', { name: 'A級' }));

    await user.click(allCheckbox());
    await user.click(actionButton('非アクティブにする'));
    await user.click(openDialog().getByRole('button', { name: '非アクティブにする' }));

    await waitFor(() => expect(calls(BULK_PATH)).toHaveLength(1));
    expect(sentBody()).toEqual({ ids: ['u'], isActive: false });
  });

  test.each([
    ['アクティブにする', true],
    ['非アクティブにする', false],
  ])('「%s」は確認の後に送り，一覧を取り直して選択を解除する', async (label, isActive) => {
    const user = await open();
    await user.click(checkbox('選手ア'));
    await user.click(checkbox('選手ウ'));
    const before = calls('/api/players?').length;

    await user.click(actionButton(label));
    expect(calls(BULK_PATH)).toHaveLength(0);
    expect(openDialog().getByText(/2 人/)).toBeInTheDocument();
    await user.click(openDialog().getByRole('button', { name: label }));

    await waitFor(() => expect(calls('/api/players?').length).toBeGreaterThan(before));
    expect(calls(BULK_PATH)[0][1]?.method).toBe('PATCH');
    expect(sentBody()).toEqual({ ids: ['a', 'u'], isActive });
    await screen.findByText('選手ア');
    expect(actions()).not.toBeInTheDocument();
    expect(document.querySelector('dialog[open]')).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('確認でキャンセルすると送らず，選択を残す', async () => {
    const user = await open();
    await user.click(checkbox('選手ア'));
    await user.click(actionButton('非アクティブにする'));

    await user.click(openDialog().getByRole('button', { name: 'キャンセル' }));

    expect(calls(BULK_PATH)).toHaveLength(0);
    expect(checkbox('選手ア')).toBeChecked();
  });

  test('404 なら一覧を取り直し，メッセージを出して，いなくなった選手を選択から外す', async () => {
    const user = await open();
    await user.click(checkbox('選手ア'));
    await user.click(checkbox('選手イ'));
    bulkResponse = async () => {
      players = [I, U];
      return Response.json({ error: PLAYER_MESSAGES.bulkNotFound }, { status: 404 });
    };

    await user.click(actionButton('非アクティブにする'));
    await user.click(openDialog().getByRole('button', { name: '非アクティブにする' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(PLAYER_MESSAGES.bulkNotFound);
    await waitFor(() => expect(screen.queryByText('選手ア')).not.toBeInTheDocument());
    await waitFor(() => expect(actions()).toHaveTextContent('1 人を選択中'));
    expect(document.querySelector('dialog[open]')).toBeNull();
  });

  test.each<[string, () => Promise<Response>, string]>([
    ['500', async () => new Response(null, { status: 500 }), PLAYER_MESSAGES.bulkUpdateFailed],
    ['通信エラー', async () => Promise.reject(new TypeError('Failed to fetch')), AUTH_MESSAGES.networkError],
  ])('失敗（%s）ならメッセージを出し，選択を残す', async (_label, response, message) => {
    bulkResponse = response;
    const user = await open();
    await user.click(checkbox('選手ア'));

    await user.click(actionButton('非アクティブにする'));
    await user.click(openDialog().getByRole('button', { name: '非アクティブにする' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(checkbox('選手ア')).toBeChecked();
  });

  test('送信中は確定ボタンを押せず，二重に送らない', async () => {
    let release!: (res: Response) => void;
    bulkResponse = () => new Promise((resolve) => (release = resolve));
    const user = await open();
    await user.click(checkbox('選手ア'));
    await user.click(actionButton('非アクティブにする'));

    await user.dblClick(openDialog().getByRole('button', { name: '非アクティブにする' }));

    expect(openDialog().getByRole('button', { name: '変更中...' })).toBeDisabled();
    expect(calls(BULK_PATH)).toHaveLength(1);
    release(Response.json({ updated: 1 }));
    await waitFor(() => expect(actions()).not.toBeInTheDocument());
  });

  test('ほかの人が選手を削除したら，その選手は選択から外れる', async () => {
    const user = await open();
    await user.click(allCheckbox());

    players = [A, I];
    emitDbChange('players');

    await waitFor(() => expect(actions()).toHaveTextContent('2 人を選択中'));
  });

  test('閲覧メンバーには，チェックも操作もまとめて登録も出ない', async () => {
    await open('viewer');

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(actions()).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'まとめて登録' })).not.toBeInTheDocument();
  });

  test('「まとめて登録」で登録の画面へ移る', async () => {
    const user = await open();

    await user.click(screen.getByRole('button', { name: 'まとめて登録' }));

    expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/\/players\/import$/));
  });
});

/** 仕様: 画面の並び順で出す．0 件・読み込み中・取得エラーでは押せない．閲覧メンバーも使える */
describe('PlayersPage: CSV 出力', () => {
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:test');
  let downloads: string[];

  beforeEach(() => {
    downloads = [];
    createObjectURL.mockClear();
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
  });

  afterEach(async () => {
    // 保存の後始末（revokeObjectURL）は少し遅れて呼ばれるため，差し替えを外す前に済ませる
    await new Promise((resolve) => setTimeout(resolve, 0));
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  });

  const csvButton = () => screen.getByRole('button', { name: 'CSV 出力' });

  function readText(blob: Blob): Promise<string> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });
  }

  test('閲覧メンバーも，並べ替え・絞り込みをした画面の順で出力できる', async () => {
    const user = await open('viewer');
    await user.click(screen.getByRole('button', { name: '級' }));
    await user.click(screen.getByRole('button', { name: '級で絞り込む' }));
    const panel = within(screen.getByRole('group', { name: '級の絞り込み' }));
    await user.click(panel.getByRole('checkbox', { name: 'A級' }));
    await user.click(panel.getByRole('checkbox', { name: 'B級' }));

    await user.click(csvButton());

    expect(downloads).toEqual([expect.stringMatching(/\.csv$/)]);
    const text = await readText(createObjectURL.mock.calls[0][0]);
    expect(text.replace(/^\uFEFF/, '').split('\r\n')).toEqual([
      '名前,よみ,級,区分,種別,所属かるた会名,状態',
      '選手ウ,う,A級,未設定,正規,,アクティブ',
      '選手ア,あ,B級,未設定,正規,,アクティブ',
      '',
    ]);
  });

  test('0 件なら押せない', async () => {
    players = [];
    renderWithAuth(<PlayersPage />);
    await screen.findByText(PLAYER_MESSAGES.empty);

    expect(csvButton()).toBeDisabled();
  });

  test('読み込み中は押せず，読み込んだら押せる', async () => {
    let release!: (res: Response) => void;
    listResponse = () => new Promise((resolve) => (release = resolve));
    renderWithAuth(<PlayersPage />);
    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
    expect(csvButton()).toBeDisabled();

    release(Response.json(players));

    await waitFor(() => expect(csvButton()).toBeEnabled());
  });

  test('一覧が出た後の取り直しに失敗したら押せない', async () => {
    const user = await open();
    expect(csvButton()).toBeEnabled();
    listResponse = async () => Response.json({ error: '取得エラー' }, { status: 500 });

    await user.selectOptions(document.getElementById('active-filter') as HTMLSelectElement, 'all');

    expect(await screen.findByText('取得エラー')).toBeInTheDocument();
    expect(csvButton()).toBeDisabled();
  });
});

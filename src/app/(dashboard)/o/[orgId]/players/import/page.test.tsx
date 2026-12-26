import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { renderWithAuth } from '@/test-utils/auth';
import { createPlayer } from '@/test-utils/fixtures/player';
import { emitDbChange } from '@/test-utils/realtime';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

import ImportPlayersPage from './page';

/**
 * 仕様: 貼り付けた表の解釈とエラーを確認の表に出し，エラーが 1 行でもあれば登録できない．
 * 既存の選手（非アクティブを含む）と同名の行は既定で外し，選べば含められる．貼り付けた中の同名は警告だけ．
 * 表を書き換えると選択は初期化．151 行以上は登録できない．送信中の二重送信なし．失敗時はメッセージを出す
 */

const BULK_PATH = '/api/players/bulk';

let players: ReturnType<typeof createPlayer>[];
let sourceStatus: number;
let bulkResponse: () => Promise<Response>;

function calls(prefix: string) {
  return vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith(prefix));
}

function sentPlayers(index = 0) {
  return JSON.parse(String(calls(BULK_PATH)[index][1]?.body)).players;
}

function submitButton() {
  return screen.getByRole('button', { name: /人を登録$|^登録中/ });
}

function paste(text: string) {
  fireEvent.change(screen.getByLabelText('選手の表'), { target: { value: text } });
}

function preview() {
  return within(screen.getByRole('region', { name: '登録する内容の確認' }));
}

function rowOf(name: string) {
  return within(preview().getByRole('cell', { name }).closest('tr')!);
}

beforeEach(() => {
  router.push.mockClear();
  router.replace.mockClear();
  players = [];
  sourceStatus = 200;
  bulkResponse = async () => Response.json({ created: 1 }, { status: 201 });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === BULK_PATH) return bulkResponse();
      if (url.startsWith('/api/players?')) return Response.json(players, { status: sourceStatus });
      if (url === '/api/grade-options') return Response.json([{ id: 'g1', label: '社会人', sort_order: 1 }]);
      throw new Error(`想定していない取得: ${url}`);
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 照合の相手が届く前は確認の表が出ないため，出るまで待つ */
async function setup(text: string) {
  renderWithAuth(<ImportPlayersPage />);
  paste(text);
  await screen.findByRole('region', { name: '登録する内容の確認' });
  return userEvent.setup();
}

describe('ImportPlayersPage（まとめて登録）', () => {
  test('解釈を確認の表に出し，登録すると一覧へ戻る', async () => {
    const user = await setup('名前\tよみ\t級\t区分\t所属\n山田\tヤマダ\ta級\t社会人\n佐藤\tさとう\t\t\t他会');

    expect(rowOf('山田').getAllByRole('cell').map((c) => c.textContent).slice(1)).toEqual([
      '2', '山田', 'やまだ', 'A級', '社会人', '正規', '',
    ]);
    expect(rowOf('佐藤').getAllByRole('cell').map((c) => c.textContent).slice(1)).toEqual([
      '3', '佐藤', 'さとう', 'C級', '未設定', 'ゲスト（他会）', '',
    ]);

    await user.click(screen.getByRole('button', { name: '2 人を登録' }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/\/players$/)));
    expect(calls(BULK_PATH)[0][1]?.method).toBe('POST');
    expect(sentPlayers()).toEqual([
      { name: '山田', nameKana: 'やまだ', rank: 'A', gradeOptionId: 'g1', guestOrgName: '' },
      { name: '佐藤', nameKana: 'さとう', rank: 'C', gradeOptionId: null, guestOrgName: '他会' },
    ]);
  });

  test('エラーが 1 行でもあれば，理由を示して登録できない', async () => {
    await setup('山田\tやまだ\n佐藤\t佐藤');

    expect(rowOf('山田').getByRole('checkbox')).toBeChecked();
    expect(preview().getByText('よみはひらがなで入力してください')).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();
    fireEvent.submit(submitButton().closest('form')!);
    expect(calls(BULK_PATH)).toHaveLength(0);

    paste('山田\tやまだ\n佐藤\tさとう');
    expect(submitButton()).toBeEnabled();
  });

  test('照合の相手は，非アクティブを含む選手を取得する', async () => {
    await setup('山田\tやまだ');

    expect(String(calls('/api/players?')[0][0])).toContain('active=all');
    expect(String(calls('/api/players?')[0][0])).not.toContain('include_deleted');
  });

  test.each([true, false])('既存の選手（is_active=%s）と同名の行は既定で外し，選べば含められる', async (isActive) => {
    players = [createPlayer({ name: '山田 太郎', is_active: isActive })];
    const user = await setup('山田太郎\tやまだたろう\n佐藤\tさとう');

    const checkbox = rowOf('山田太郎').getByRole('checkbox');
    expect(checkbox).not.toBeChecked();
    expect(rowOf('山田太郎').getByText(/登録されています/)).toBeInTheDocument();
    expect(rowOf('佐藤').getByRole('checkbox')).toBeChecked();
    expect(screen.getByRole('button', { name: '1 人を登録' })).toBeEnabled();

    await user.click(checkbox);
    await user.click(screen.getByRole('button', { name: '2 人を登録' }));

    await waitFor(() => expect(calls(BULK_PATH)).toHaveLength(1));
    expect(sentPlayers().map((p: { name: string }) => p.name)).toEqual(['山田太郎', '佐藤']);
  });

  test('外した行は送らない', async () => {
    const user = await setup('山田\tやまだ\n佐藤\tさとう');

    await user.click(rowOf('山田').getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: '1 人を登録' }));

    await waitFor(() => expect(calls(BULK_PATH)).toHaveLength(1));
    expect(sentPlayers().map((p: { name: string }) => p.name)).toEqual(['佐藤']);
  });

  test('全員を外したら登録できない', async () => {
    players = [createPlayer({ name: '山田' })];
    await setup('山田\tやまだ');

    expect(submitButton()).toBeDisabled();
  });

  test('貼り付けた中の同名は警告だけで，どちらも登録する', async () => {
    await setup('山田\tやまだ\n山田\tやまだ');

    expect(preview().getAllByRole('checkbox').every((c) => (c as HTMLInputElement).checked)).toBe(true);
    expect(preview().getByText('2行目と同じ名前です')).toBeInTheDocument();
    expect(preview().getByText('1行目と同じ名前です')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2 人を登録' })).toBeEnabled();
  });

  test('表を書き換えると，選択は初期化される', async () => {
    players = [createPlayer({ name: '山田' })];
    const user = await setup('山田\tやまだ\n佐藤\tさとう');
    await user.click(rowOf('山田').getByRole('checkbox'));
    await user.click(rowOf('佐藤').getByRole('checkbox'));

    paste('山田\tやまだ\n佐藤\tさとう\n鈴木\tすずき');

    expect(rowOf('山田').getByRole('checkbox')).not.toBeChecked();
    expect(rowOf('佐藤').getByRole('checkbox')).toBeChecked();
    expect(rowOf('鈴木').getByRole('checkbox')).toBeChecked();
  });

  test('150 行は登録でき，151 行は登録できない', async () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `選手${i}\tあ`).join('\n');
    await setup(lines(150));
    expect(screen.getByRole('button', { name: '150 人を登録' })).toBeEnabled();

    paste(lines(151));

    expect(screen.getByRole('alert')).toHaveTextContent('151 人分');
    expect(submitButton()).toBeDisabled();
  });

  test('送信中は二重に送らず，成功した後も再送できない', async () => {
    let release!: (res: Response) => void;
    bulkResponse = () => new Promise((resolve) => (release = resolve));
    await setup('山田\tやまだ');
    const form = submitButton().closest('form')!;

    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(await screen.findByRole('button', { name: '登録中...' })).toBeDisabled();
    expect(calls(BULK_PATH)).toHaveLength(1);

    release(Response.json({ created: 1 }, { status: 201 }));
    await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
    fireEvent.submit(form);
    expect(calls(BULK_PATH)).toHaveLength(1);
  });

  test.each<[string, () => Promise<Response>, string]>([
    ['API のメッセージ', async () => Response.json({ error: '1人目: 級が不正です' }, { status: 400 }), '1人目: 級が不正です'],
    ['本文の無い失敗', async () => new Response(null, { status: 500 }), PLAYER_MESSAGES.createFailed],
    ['通信エラー', async () => Promise.reject(new TypeError('Failed to fetch')), AUTH_MESSAGES.networkError],
  ])('失敗（%s）ならメッセージを出し，入力を残して再送できる', async (_label, response, message) => {
    bulkResponse = response;
    const user = await setup('山田\tやまだ');

    await user.click(submitButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByLabelText('選手の表')).toHaveValue('山田\tやまだ');
    await waitFor(() => expect(submitButton()).toBeEnabled());
  });

  test('応答だけが届かず登録は済んでいたら，再送信で二重に登録しない', async () => {
    bulkResponse = async () => {
      players = [createPlayer({ name: '山田' })];
      throw new TypeError('Failed to fetch');
    };
    const user = await setup('山田\tやまだ');

    await user.click(submitButton());

    await waitFor(() => expect(rowOf('山田').getByRole('checkbox')).not.toBeChecked());
    expect(submitButton()).toBeDisabled();
  });

  test('ほかの人が同じ名前の選手を登録したら，その行を外す', async () => {
    await setup('山田\tやまだ');
    expect(rowOf('山田').getByRole('checkbox')).toBeChecked();

    players = [createPlayer({ name: '山田' })];
    emitDbChange('players');

    await waitFor(() => expect(rowOf('山田').getByRole('checkbox')).not.toBeChecked());
  });

  test('登録済みの選手を取得できなければ，メッセージを出して登録できない', async () => {
    sourceStatus = 500;
    renderWithAuth(<ImportPlayersPage />);
    paste('山田\tやまだ');

    expect(await screen.findByText(PLAYER_MESSAGES.importLoadFailed)).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();
  });

  test('キャンセルで一覧へ戻る', async () => {
    const user = await setup('山田\tやまだ');

    await user.click(screen.getByRole('button', { name: 'キャンセル' }));

    expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/\/players$/));
    expect(calls(BULK_PATH)).toHaveLength(0);
  });

  test('閲覧メンバーには画面を出さず，一覧へ移す', () => {
    renderWithAuth(<ImportPlayersPage />, { session: { role: 'viewer' } });

    expect(screen.queryByLabelText('選手の表')).not.toBeInTheDocument();
    expect(router.replace).toHaveBeenCalledWith(expect.stringMatching(/\/players$/));
  });
});

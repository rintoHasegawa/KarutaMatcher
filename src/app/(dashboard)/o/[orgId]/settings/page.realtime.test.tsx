import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { EDIT_CONFLICT_MESSAGES, GRADE_OPTION_MESSAGES } from '@/constants/messages';
import type { UserRole } from '@/lib/auth/roles';
import { renderWithAuth } from '@/test-utils/auth';
import {
  emitDbChange,
  emitFormShare,
  resetFormShareMock,
  sentFormShares,
  setRealtimeMembers,
} from '@/test-utils/realtime';

vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

import SettingsPage from './page';

/**
 * 設定画面の共同編集（フックを差し替えず，API の応答だけを差し替える．ロールごとの表示は page.test.tsx）
 *
 * 仕様（Issue #258）:
 * - 入力途中を共有するのは区分の名前変更だけ．追加・並べ替え・テンプレートは保存結果の反映だけ
 * - ソート順はリアルタイムで取り直さない
 * - viewer は入力途中を見られるが（「保存前の入力: ○○」），編集も送信もできない
 * - 保存に失敗したら編集欄を閉じない．衝突したら今の名前を知らせ，もう一度保存すると自分の名前になる
 */

const PATH = '/o/test-org-id/settings';
const WAIT = { timeout: 3000 };

type Option = { id: string; template_id: string; label: string; sort_order: number };

let options: Option[];
let template: { id: string; name: string } | null;
let respondPatch: (body: { label: string; expectedLabel: string }) => unknown;
const fetchMock = vi.fn();

const okRes = (data: unknown) => ({ ok: true, status: 200, json: async () => data });
const errRes = (status: number, data: unknown) => ({ ok: false, status, json: async () => data });

function rename(id: string, label: string) {
  options = options.map((o) => (o.id === id ? { ...o, label } : o));
}

const bodies = (method: string) =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === method)
    .map(([, init]) => JSON.parse(init.body));
const getCount = (path: string) =>
  fetchMock.mock.calls.filter(([url, init]) => url === path && !init?.method).length;

/** 区分の行（表示中の名前で探す） */
const rowOf = (id: string) => document.querySelector(`[data-id="${id}"]`) as HTMLElement;
const editInput = (id: string) => within(rowOf(id)).getByRole('textbox');

let stamp = 0;
function emitRemote(
  key: string,
  value: unknown,
  base: unknown,
  overrides: Record<string, unknown> = {},
) {
  stamp += 1000;
  emitFormShare({
    path: PATH,
    c: 'tab-hanako',
    u: 'hanako',
    entries: [{ key, n: stamp, c: 'tab-hanako', u: 'hanako', value, base, seen: [] }],
    cleared: [],
    typing: [key],
    ...overrides,
  });
}

async function renderAs(role: UserRole) {
  const user = userEvent.setup();
  const view = renderWithAuth(<SettingsPage />, { session: { role } });
  await screen.findByText('社会人');
  return { user, ...view };
}

async function startEdit(user: ReturnType<typeof userEvent.setup>, id: string, label?: string) {
  await user.click(within(rowOf(id)).getByRole('button', { name: '編集' }));
  if (label === undefined) return;
  await user.clear(editInput(id));
  await user.type(editInput(id), label);
}

const save = (user: ReturnType<typeof userEvent.setup>, id: string) =>
  user.click(within(rowOf(id)).getByRole('button', { name: '保存' }));

beforeEach(() => {
  options = [
    { id: 'o1', template_id: 't1', label: '社会人', sort_order: 1 },
    { id: 'o2', template_id: 't1', label: '大学生', sort_order: 2 },
  ];
  template = { id: 't1', name: 'かるた会用' };
  stamp = 0;
  respondPatch = ({ label }) => {
    rename('o1', label);
    return okRes(options[0]);
  };
  resetFormShareMock();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') return respondPatch(JSON.parse(String(init.body)));
    if (init?.method) return okRes({});
    if (url === '/api/grade-options') return okRes(options);
    if (url === '/api/grade-templates') return okRes(template);
    if (url === '/api/sort-settings') return okRes({ sortOrder: ['name', 'rank', 'grade'] });
    if (url === '/api/members/names') return okRes({ hanako: '花子' });
    return okRes([]);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  resetFormShareMock();
  vi.unstubAllGlobals();
});

describe('区分の名前変更の共有', () => {
  test('入力途中の名前を送り，一覧の行には保存前の入力として出す', async () => {
    const { user } = await renderAs('editor');
    await startEdit(user, 'o1', '大人');

    const entries = () => sentFormShares().flatMap((p) => p.entries as Record<string, unknown>[]);
    await waitFor(() => expect(entries().at(-1)).toMatchObject({ value: '大人', base: '社会人' }));
    for (const payload of sentFormShares()) expect(payload.path).toBe(PATH);

    // ほかの人の入力途中は，保存済みの名前と並べて出す
    emitRemote(String(entries()[0].key).replace('o1', 'o2'), '院生', '大学生');
    expect(rowOf('o2')).toHaveTextContent('大学生');
    expect(rowOf('o2')).toHaveTextContent('保存前の入力: 院生');
    expect(editInput('o1')).toHaveValue('大人');
  });

  test('同じ区分を編集中なら，ほかの人の入力が編集欄に出る', async () => {
    const { user } = await renderAs('editor');
    await startEdit(user, 'o1');
    emitRemote('grade:o1', '一般', '社会人');
    expect(editInput('o1')).toHaveValue('一般');
  });

  test('取消すると，自分の入力を取り消したことを知らせて編集欄を閉じる', async () => {
    const { user } = await renderAs('editor');
    await startEdit(user, 'o1', '大人');
    await user.click(within(rowOf('o1')).getByRole('button', { name: '取消' }));

    expect(within(rowOf('o1')).queryByRole('textbox')).not.toBeInTheDocument();
    expect(rowOf('o1')).not.toHaveTextContent('保存前の入力');
    expect(sentFormShares().at(-1)).toMatchObject({ cleared: [{ kind: 'discarded' }] });
  });

  test('viewer は入力途中と入力中の人を見られるが，編集の操作は無く，何も送らない', async () => {
    setRealtimeMembers([{ userId: 'hanako', path: PATH, presence_ref: 'r1' }]);
    await renderAs('viewer');
    emitRemote('grade:o1', '大人', '社会人');

    expect(screen.getByText('保存前の入力: 大人')).toBeInTheDocument();
    expect(await screen.findByText('花子さんが入力中')).toBeInTheDocument();
    expect(rowOf('o1')).toHaveTextContent('社会人');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(rowOf('o1')).queryByRole('button')).not.toBeInTheDocument();
    // 在席を見て全件を送り直す時刻（700ms 後）を過ぎても送らない
    await act(() => new Promise((resolve) => setTimeout(resolve, 1000)));
    expect(sentFormShares()).toEqual([]);
  });

  test('区分の追加の入力は送らない', async () => {
    const { user } = await renderAs('editor');
    await user.type(screen.getByPlaceholderText('新しい区分名'), '中学生');
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(sentFormShares()).toEqual([]);
  });

  test('別の画面の内容・形の違う内容は出さない', async () => {
    await renderAs('viewer');
    emitRemote('grade:o1', '大人', '社会人', { path: '/o/other-org/settings' });
    emitRemote('grade:o1', 1, '社会人');
    emitRemote('sortOrder', 'x', 'y');
    expect(screen.queryByText(/保存前の入力/)).not.toBeInTheDocument();
  });
});

describe('区分の名前の保存', () => {
  test('編集を始めたときの名前を付けて送り，成功したら編集欄を閉じて保存したことを知らせる', async () => {
    const { user } = await renderAs('editor');
    await startEdit(user, 'o1', '大人');
    await save(user, 'o1');

    await waitFor(() => expect(screen.getByText('大人')).toBeInTheDocument());
    expect(bodies('PATCH')).toEqual([{ label: '大人', expectedLabel: '社会人' }]);
    expect(within(rowOf('o1')).queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByText(/保存前の入力/)).not.toBeInTheDocument();
    expect(sentFormShares().at(-1)).toMatchObject({ cleared: [{ kind: 'saved' }] });
  });

  test('ぶつかったら入力を残して今の名前を知らせ，もう一度保存すると自分の名前で保存する', async () => {
    const { user } = await renderAs('editor');
    await startEdit(user, 'o1', '大人');
    const succeed = respondPatch;
    respondPatch = () => {
      rename('o1', '一般');
      return errRes(409, { error: EDIT_CONFLICT_MESSAGES.changedByOthers, current: '一般' });
    };
    await save(user, 'o1');

    expect(await screen.findByText(EDIT_CONFLICT_MESSAGES.gradeLabel('一般'))).toBeInTheDocument();
    expect(editInput('o1')).toHaveValue('大人');

    respondPatch = succeed;
    await save(user, 'o1');
    await waitFor(() => expect(screen.getByText('大人')).toBeInTheDocument());
    expect(bodies('PATCH')[1]).toEqual({ label: '大人', expectedLabel: '一般' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('衝突以外の失敗でも編集欄を閉じず，入力を残してエラーを出す', async () => {
    const { user } = await renderAs('editor');
    await startEdit(user, 'o1', '大人');
    respondPatch = () => errRes(500, { error: '更新できませんでした' });
    await save(user, 'o1');

    expect(await screen.findByText('更新できませんでした')).toBeInTheDocument();
    expect(editInput('o1')).toHaveValue('大人');
  });

  test.each<[string, () => unknown]>([
    [
      '通信エラー',
      () => {
        throw new TypeError('Failed to fetch');
      },
    ],
    [
      '応答が JSON でない失敗',
      () => ({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      }),
    ],
  ])('%sでもエラーを出し，編集欄と入力を残す．もう一度押せば保存できる', async (_label, fail) => {
    const { user } = await renderAs('editor');
    await startEdit(user, 'o1', '大人');
    const succeed = respondPatch;
    respondPatch = fail;
    await save(user, 'o1');

    expect(await screen.findByText(GRADE_OPTION_MESSAGES.updateFailed)).toBeInTheDocument();
    expect(editInput('o1')).toHaveValue('大人');

    respondPatch = succeed;
    await save(user, 'o1');
    await waitFor(() => expect(within(rowOf('o1')).queryByRole('textbox')).not.toBeInTheDocument());
    expect(rowOf('o1')).toHaveTextContent('大人');
    expect(bodies('PATCH')).toEqual(Array(2).fill({ label: '大人', expectedLabel: '社会人' }));
    expect(screen.queryByText(GRADE_OPTION_MESSAGES.updateFailed)).not.toBeInTheDocument();
  });

  test.each<[string, () => unknown, string]>([
    [
      'サーバーのエラー',
      () => errRes(500, { error: '更新できませんでした' }),
      '更新できませんでした',
    ],
    [
      '通信エラー',
      () => {
        throw new TypeError('Failed to fetch');
      },
      GRADE_OPTION_MESSAGES.updateFailed,
    ],
  ])(
    '保存の失敗（%s）の表示は，ほかの人の変更を反映しても消えない',
    async (_label, fail, message) => {
      const { user } = await renderAs('editor');
      await startEdit(user, 'o1', '大人');
      respondPatch = fail;
      await save(user, 'o1');
      await screen.findByText(message);

      rename('o2', '院生');
      emitDbChange('grade_options');
      await waitFor(() => expect(rowOf('o2')).toHaveTextContent('院生'), WAIT);
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(editInput('o1')).toHaveValue('大人');
    },
  );

  test('取得の失敗の表示は，次の取り直しに成功すると消える', async () => {
    await renderAs('editor');
    const respond = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url === '/api/grade-options' ? errRes(500, {}) : respond(url, init),
    );
    emitDbChange('grade_options');
    expect(
      await screen.findByText(GRADE_OPTION_MESSAGES.fetchFailed, undefined, WAIT),
    ).toBeInTheDocument();

    fetchMock.mockImplementation(respond);
    rename('o2', '院生');
    emitDbChange('grade_options');
    await waitFor(() => expect(rowOf('o2')).toHaveTextContent('院生'), WAIT);
    expect(screen.queryByText(GRADE_OPTION_MESSAGES.fetchFailed)).not.toBeInTheDocument();
  });

  test('ぶつかった後に，編集を始めたときの名前へ戻すと，自分の変更として保存する', async () => {
    const { user } = await renderAs('editor');
    await startEdit(user, 'o1', '大人');
    const succeed = respondPatch;
    respondPatch = () => {
      rename('o1', '一般');
      return errRes(409, { error: EDIT_CONFLICT_MESSAGES.changedByOthers, current: '一般' });
    };
    await save(user, 'o1');
    await screen.findByText(EDIT_CONFLICT_MESSAGES.gradeLabel('一般'));

    await user.clear(editInput('o1'));
    await user.type(editInput('o1'), '社会人');
    expect(editInput('o1')).toHaveValue('社会人');
    respondPatch = succeed;
    await save(user, 'o1');
    await waitFor(() => expect(within(rowOf('o1')).queryByRole('textbox')).not.toBeInTheDocument());
    expect(bodies('PATCH')[1]).toEqual({ label: '社会人', expectedLabel: '一般' });
    expect(rowOf('o1')).toHaveTextContent('社会人');
    expect(rowOf('o1')).not.toHaveTextContent('保存前の入力');
  });
});

describe('ほかの人の保存の反映', () => {
  test('区分の追加・並べ替え・名前の変更が反映され，自分の編集中の入力は残る', async () => {
    const { user } = await renderAs('editor');
    await startEdit(user, 'o1', '大人');
    options = [
      { ...options[1], label: '学生', sort_order: 1 },
      { ...options[0], label: '一般', sort_order: 2 },
      { id: 'o3', template_id: 't1', label: '高校生', sort_order: 3 },
    ];
    emitDbChange('grade_options');

    expect(await screen.findByText('高校生', undefined, WAIT)).toBeInTheDocument();
    expect(
      [...document.querySelectorAll('[data-id]')].map((el) => el.getAttribute('data-id')),
    ).toEqual(['o2', 'o1', 'o3']);
    expect(rowOf('o2')).toHaveTextContent('学生');
    expect(editInput('o1')).toHaveValue('大人');

    // 編集を始めたときの名前のまま送る（気付かないうちに上書きしない）
    await save(user, 'o1');
    await waitFor(() =>
      expect(bodies('PATCH')).toEqual([{ label: '大人', expectedLabel: '社会人' }]),
    );
  });

  test('編集していた区分が削除されたら，そのことを知らせる', async () => {
    const { user } = await renderAs('editor');
    await startEdit(user, 'o1', '大人');
    options = options.slice(1);
    emitDbChange('grade_options');
    expect(
      await screen.findByText(EDIT_CONFLICT_MESSAGES.gradeDeleted, undefined, WAIT),
    ).toBeInTheDocument();
    expect(rowOf('o1')).toBeNull();
  });

  test('テンプレートの変更は反映するが，ソート順は取り直さない', async () => {
    await renderAs('viewer');
    expect(getCount('/api/sort-settings')).toBe(1);
    template = { id: 't2', name: '学校用' };
    emitDbChange('organizations');
    emitDbChange('grade_templates');

    expect(await screen.findByText('学校用', undefined, WAIT)).toBeInTheDocument();
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(getCount('/api/sort-settings')).toBe(1);
  });
});

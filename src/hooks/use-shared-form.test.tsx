import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  FORM_SHARE_CONFIRM_MS,
  FORM_SHARE_RESEND_DELAY_MS,
  FORM_SHARE_SEND_INTERVAL_MS,
  FORM_SHARE_TYPING_MS,
} from '@/constants/realtime';
import type { PresenceMeta } from '@/contexts/realtime-context';
import {
  emitFormShare,
  resetFormShareMock,
  sentFormShares,
  setRealtimeMembers,
} from '@/test-utils/realtime';

import { useSharedForm } from './use-shared-form';

let hasProvider = true;
vi.mock('@/contexts/realtime-context', async () => {
  const { realtimeContextMock } = await import('@/test-utils/realtime');
  return {
    ...realtimeContextMock,
    useRealtime: () => (hasProvider ? realtimeContextMock.useRealtime() : null),
  };
});

/**
 * 仕様（Issue #258）: 同じ画面を開いている人と，入力途中の内容を入力欄単位で共有する．
 * 自分の利用者 ID はモックの 'me'
 */

const PATH = '/o/org/players/1/edit';
const NAMES = { yamada: '山田', sato: '佐藤', me: '自分' };
const OPTIONS = {
  parseValue: (_key: string, value: unknown) => (typeof value === 'string' ? value : undefined),
};

type Props = { path: string | null; readOnly?: boolean };

let tabCount = 0;
/** 1 つのタブの在席情報（presence_ref は呼ぶたびに変わる） */
function tab(userId: string, path: string | null = PATH): PresenceMeta {
  tabCount += 1;
  return { userId, path, presence_ref: `ref-${tabCount}` };
}

function openForm({
  members = [tab('me')],
  ...props
}: Partial<Props> & { members?: PresenceMeta[] } = {}) {
  setRealtimeMembers(members);
  const hook = renderHook((p: Props) => useSharedForm({ ...p, options: OPTIONS }), {
    initialProps: { path: PATH, ...props },
  });
  act(() => {
    hook.result.current.store.setSaved(
      new Map([
        ['name', 'A'],
        ['memo', 'M'],
      ]),
    );
  });
  let current: Props = { path: PATH, ...props };
  return {
    ...hook,
    rerenderWith(patch: Partial<Props>) {
      current = { ...current, ...patch };
      hook.rerender(current);
    },
    /** 在席が変わったことを反映する */
    setMembers(next: PresenceMeta[]) {
      setRealtimeMembers(next);
      hook.rerender({ ...current });
    },
    type(key: string, value: string) {
      act(() => hook.result.current.setValue(key, value));
    },
  };
}

function shared(userId: string, overrides: Record<string, unknown> = {}, path = PATH) {
  const entry = {
    key: 'name',
    n: 5,
    c: `tab-${userId}`,
    u: userId,
    value: 'X',
    base: 'A',
    seen: [],
    ...overrides,
  };
  return {
    path,
    c: `tab-${userId}`,
    u: userId,
    entries: [entry],
    cleared: [],
    typing: [entry.key],
  };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function sentEntryCount() {
  return sentFormShares().filter((p) => (p.entries as unknown[] | undefined)?.length).length;
}

beforeEach(() => {
  vi.useFakeTimers();
  hasProvider = true;
  resetFormShareMock();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(NAMES))),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('共有', () => {
  test('入力をまとめて送り，名前は載せない', async () => {
    const form = openForm({ members: [tab('me'), tab('yamada')] });
    await advance(5000);
    form.type('name', 'X');
    expect(form.result.current.valueOf('name')).toBe('X');
    expect(sentFormShares()).toHaveLength(0);
    await advance(FORM_SHARE_SEND_INTERVAL_MS);
    expect(sentFormShares()).toHaveLength(1);
    expect(sentFormShares()[0]).toMatchObject({
      path: PATH,
      u: 'me',
      entries: [{ key: 'name', value: 'X', base: 'A', u: 'me' }],
      typing: ['name'],
    });
    expect(JSON.stringify(sentFormShares())).not.toMatch(/自分|山田/);
  });

  test('同じ画面の内容だけを受け取る', () => {
    const form = openForm();
    emitFormShare(shared('yamada', { value: 'Z' }, '/o/org/players/2/edit'));
    expect(form.result.current.valueOf('name')).toBe('A');
    emitFormShare(shared('yamada'));
    expect(form.result.current.valueOf('name')).toBe('X');
    expect(form.result.current.valueOf('memo')).toBe('M');
  });

  test('viewer（readOnly）は受け取って表示するが，人の出入りがあっても何も送らない', async () => {
    const other = tab('yamada');
    const form = openForm({ readOnly: true, members: [tab('me'), other] });
    emitFormShare(shared('yamada'));
    expect(form.result.current.valueOf('name')).toBe('X');
    form.setMembers([tab('me'), other, tab('sato')]);
    await advance(5000);
    form.setMembers([tab('me')]);
    await advance(5000);
    form.unmount();
    expect(sentFormShares()).toEqual([]);
  });

  test('path が null なら送受信しない（この画面だけの入力として動く）', async () => {
    const form = openForm({ path: null });
    form.type('name', 'X');
    emitFormShare(shared('yamada', { key: 'memo', base: 'M' }));
    await advance(5000);
    expect(form.result.current.valueOf('name')).toBe('X');
    expect(form.result.current.valueOf('memo')).toBe('M');
    expect(sentFormShares()).toEqual([]);
  });

  test('RealtimeProvider の外でも，この画面だけの入力・破棄ができる', () => {
    hasProvider = false;
    const form = openForm();
    form.type('name', 'X');
    expect(form.result.current.valueOf('name')).toBe('X');
    expect(form.result.current.hasDiscardable()).toBe(true);
    act(() => form.result.current.discard());
    expect(form.result.current.valueOf('name')).toBe('A');
  });

  test('画面を離れるとき，たまっている入力を送り，以後は受け取りも送り直しもしない', async () => {
    const form = openForm({ members: [tab('me'), tab('yamada')] });
    form.type('name', 'X');
    form.unmount();
    expect(sentEntryCount()).toBe(1);
    const count = sentFormShares().length;
    await advance(10_000);
    expect(sentFormShares()).toHaveLength(count);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('別の画面に変わったら，前の画面の入力を引き継がない', () => {
    const form = openForm();
    form.type('name', 'X');
    form.rerenderWith({ path: '/o/org/players/2/edit' });
    expect(form.result.current.valueOf('name')).toBeUndefined();
    expect(form.result.current.hasDiscardable()).toBe(false);
    emitFormShare(shared('yamada'));
    expect(form.result.current.valueOf('name')).toBeUndefined();
  });
});

describe('後から開いた人への受け渡し・離れた人の入力', () => {
  test('同じ画面に人が増えたら，すぐと 700ms 後と 3200ms 後に今の内容を全部送る', async () => {
    const me = tab('me');
    const form = openForm({ members: [me] });
    form.type('name', 'X');
    await advance(5000);
    const base = sentEntryCount();

    form.setMembers([me, tab('yamada')]);
    expect(sentEntryCount()).toBe(base + 1);
    await advance(FORM_SHARE_RESEND_DELAY_MS - 1);
    expect(sentEntryCount()).toBe(base + 1);
    await advance(1);
    expect(sentEntryCount()).toBe(base + 2);
    await advance(FORM_SHARE_CONFIRM_MS);
    expect(sentEntryCount()).toBe(base + 3);
    await advance(20_000);
    expect(sentEntryCount()).toBe(base + 3);
  });

  test('接続し直した人（同じ利用者で presence_ref が変わった）にも送る', async () => {
    const me = tab('me');
    const form = openForm({ members: [me, tab('yamada')] });
    form.type('name', 'X');
    await advance(5000);
    const base = sentEntryCount();
    form.setMembers([me, tab('yamada')]);
    expect(sentEntryCount()).toBe(base + 1);
  });

  test('別の画面の人の出入り・在席の並び替えでは送らない', async () => {
    const me = tab('me');
    const other = tab('yamada');
    const form = openForm({ members: [me, other] });
    form.type('name', 'X');
    await advance(5000);
    const base = sentFormShares().length;
    form.setMembers([other, me, tab('sato', '/o/org/history')]);
    await advance(5000);
    form.setMembers([me, other]);
    await advance(5000);
    expect(sentFormShares()).toHaveLength(base);
  });

  test('人が離れたら，残った編集者は 700ms 後に送り直し，離れた人の入力を引き継ぐ', async () => {
    const me = tab('me');
    const form = openForm({ members: [me, tab('yamada')] });
    emitFormShare(shared('yamada'));
    await advance(5000);
    const base = sentEntryCount();
    form.setMembers([me]);
    expect(sentEntryCount()).toBe(base);
    await advance(FORM_SHARE_RESEND_DELAY_MS);
    expect(sentEntryCount()).toBe(base + 1);
    await advance(10_000);
    expect(form.result.current.valueOf('name')).toBe('X');
  });

  test('編集者の画面でも，離れた人の入力の元の値が今の保存済みの値と違えば片付けて知らせる', async () => {
    const me = tab('me');
    const form = openForm({ members: [me, tab('yamada')] });
    emitFormShare(shared('yamada'));
    act(() => {
      form.result.current.store.setSaved(
        new Map([
          ['name', 'B'],
          ['memo', 'M'],
        ]),
      );
    });
    await advance(5000);
    form.setMembers([me]);
    await advance(FORM_SHARE_CONFIRM_MS);
    expect(form.result.current.valueOf('name')).toBe('B');
    expect(sentFormShares().at(-1)).toMatchObject({
      dropped: [{ key: 'name', n: 5, c: 'tab-yamada' }],
    });
  });

  test('viewer は，離れた人の入力を 2500ms 後に片付ける', async () => {
    const me = tab('me');
    const form = openForm({ readOnly: true, members: [me, tab('yamada')] });
    emitFormShare(shared('yamada'));
    await advance(5000);
    form.setMembers([me]);
    await advance(FORM_SHARE_CONFIRM_MS - 1);
    expect(form.result.current.valueOf('name')).toBe('X');
    await advance(1);
    expect(form.result.current.valueOf('name')).toBe('A');
  });

  test('viewer でも，残った人が送り直した入力は片付けない．離れた直後に届いただけのものは片付ける', async () => {
    const me = tab('me');
    const sato = tab('sato');
    const form = openForm({ readOnly: true, members: [me, sato, tab('yamada')] });
    emitFormShare(shared('yamada'));
    emitFormShare(shared('yamada', { key: 'memo', base: 'M', n: 6 }));
    await advance(5000);
    form.setMembers([me, sato]);
    // 離れた本人が最後に送ったもの
    await advance(50);
    emitFormShare(shared('yamada', { key: 'memo', base: 'M', n: 7 }));
    await advance(FORM_SHARE_RESEND_DELAY_MS);
    // 残った人からの送り直し
    emitFormShare({ ...shared('yamada'), c: 'tab-sato', u: 'sato', typing: [] });
    await advance(FORM_SHARE_CONFIRM_MS);
    expect(form.result.current.valueOf('name')).toBe('X');
    expect(form.result.current.valueOf('memo')).toBe('M');
  });
});

describe('入力中の表示', () => {
  test('名前は userId から引いて出し，最後の入力から 5 秒で消える', async () => {
    const form = openForm({ members: [tab('me'), tab('yamada'), tab('sato')] });
    await advance(0);
    emitFormShare({ ...shared('yamada'), name: '偽の名前' });
    expect(form.result.current.typingLabel('name')).toBe('山田さんが入力中');
    expect(form.result.current.typingLabel('memo')).toBeNull();
    await advance(1000);
    emitFormShare(shared('sato', { n: 6 }));
    expect(form.result.current.typingLabel('name')).toBe('山田さん，佐藤さんが入力中');
    await advance(FORM_SHARE_TYPING_MS - 1000);
    expect(form.result.current.typingLabel('name')).toBe('佐藤さんが入力中');
    await advance(1000);
    expect(form.result.current.typingLabel('name')).toBeNull();
  });

  test('同じ画面にいない人・名前の分からない人・別のタブの自分は出さない', async () => {
    const form = openForm({
      members: [tab('me'), tab('me'), tab('unknown'), tab('yamada', '/o/org/history')],
    });
    await advance(0);
    for (const [i, user] of ['me', 'unknown', 'yamada'].entries())
      emitFormShare(shared(user, { n: 5 + i }));
    expect(form.result.current.typingLabel('name')).toBeNull();
  });
});

describe('破棄', () => {
  test('消えるのは，自分が最後に触った欄と，もうその画面にいない人の欄だけ', async () => {
    const me = tab('me');
    const yamada = tab('yamada');
    const form = openForm({ members: [me, yamada, tab('sato')] });
    act(() => {
      form.result.current.store.setSaved(
        new Map([
          ['name', 'A'],
          ['memo', 'M'],
          ['kana', 'K'],
        ]),
      );
    });
    emitFormShare(shared('yamada'));
    emitFormShare(shared('sato', { key: 'memo', base: 'M' }));
    expect(form.result.current.hasDiscardable()).toBe(false);
    form.setMembers([me, yamada]);
    await advance(0); // 名前の取得を終わらせる
    form.type('kana', 'k2');
    expect(form.result.current.hasDiscardable()).toBe(true);
    expect(form.result.current.hasDiscardable((key) => key === 'name')).toBe(false);

    act(() => form.result.current.discard());
    const { valueOf } = form.result.current;
    expect([valueOf('name'), valueOf('memo'), valueOf('kana')]).toEqual(['X', 'M', 'K']);
    expect(form.result.current.hasDiscardable()).toBe(false);
  });

  test('自分の欄でも，ほかの人が後から入力したら自分の破棄では消えない', async () => {
    const form = openForm({ members: [tab('me'), tab('yamada')] });
    await advance(0);
    form.type('name', 'mine');
    emitFormShare(shared('yamada', { n: 50 }));
    act(() => form.result.current.discard());
    expect(form.result.current.valueOf('name')).toBe('X');
  });

  test('対象の欄を絞って破棄できる', () => {
    const form = openForm();
    form.type('name', 'X');
    form.type('memo', 'N');
    act(() => form.result.current.discard((key) => key === 'name'));
    expect(form.result.current.valueOf('name')).toBe('A');
    expect(form.result.current.valueOf('memo')).toBe('N');
  });
});

describe('変換と知らせ', () => {
  test('日本語入力の変換中の文字は送らず，確定してから送る', async () => {
    const form = openForm();
    const handlers = form.result.current.compositionHandlers('name');
    act(() => handlers.onCompositionStart());
    form.type('name', 'か');
    await advance(1000);
    expect(form.result.current.valueOf('name')).toBe('か');
    expect(sentEntryCount()).toBe(0);
    form.type('name', '歌');
    act(() => handlers.onCompositionEnd());
    await advance(FORM_SHARE_SEND_INTERVAL_MS);
    expect(sentFormShares().at(-1)!.entries).toEqual([expect.objectContaining({ value: '歌' })]);
  });

  test('届かないまま上書きされたら知らせ，入力し直したら知らせを消す', async () => {
    const form = openForm();
    form.type('name', 'mine');
    await advance(3000);
    expect(form.result.current.overwrittenNotice).toBeNull();
    emitFormShare(shared('yamada', { n: 50 }));
    expect(form.result.current.valueOf('name')).toBe('X');
    expect(form.result.current.overwrittenNotice).toMatch(/置き換わりました/);
    form.type('name', 'mine2');
    expect(form.result.current.overwrittenNotice).toBeNull();
  });
});

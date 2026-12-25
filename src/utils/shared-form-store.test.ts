// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  FORM_SHARE_DELIVERY_MS,
  FORM_SHARE_MAX_FIELDS,
  FORM_SHARE_SEND_INTERVAL_MS,
  FORM_SHARE_TEXT_MAX_LENGTH,
  FORM_SHARE_TYPING_MS,
} from '@/constants/realtime';

import {
  createSharedFormStore,
  isDirtyEntry,
  readSharedValue,
  type SharedFormStoreOptions,
} from './shared-form-store';

/**
 * 仕様（Issue #258）: 同じ画面を開いている人と，入力途中の内容を入力欄単位で共有する．
 * 画面を 2〜3 個の store で表し，送られた内容を手元で受け渡して，届く順・届かない場合を作る
 */

const PATH = '/o/org/players/1/edit';

type Payload = Record<string, unknown>;

function parseText(_key: string, value: unknown): unknown {
  return typeof value === 'string' && value.length <= FORM_SHARE_TEXT_MAX_LENGTH
    ? value
    : undefined;
}

type ScreenOptions = Partial<SharedFormStoreOptions> & {
  saved?: Record<string, string>;
  readOnly?: boolean;
};

/** 1 人分の画面．送った内容は，take で取り出して渡すまで相手に届かない */
function openScreen(
  userId: string,
  { saved = { name: 'A', memo: 'M' }, readOnly, ...options }: ScreenOptions = {},
) {
  const store = createSharedFormStore({ parseValue: parseText, ...options });
  const sent: Payload[] = [];
  store.open(PATH);
  if (!readOnly) store.connect({ userId, send: (payload) => sent.push(structuredClone(payload)) });
  store.setSaved(new Map(Object.entries(saved)));
  return {
    store,
    sent,
    value: (key = 'name') => readSharedValue(store.getSnapshot(), key),
    entry: (key = 'name') => store.getSnapshot().entries.get(key),
    take: () => {
      store.flush();
      return sent.splice(0);
    },
    save(saved: Record<string, string>) {
      return store.setSaved(new Map(Object.entries(saved)));
    },
  };
}

type Screen = ReturnType<typeof openScreen>;

/** from がためている内容を全部 to に届ける */
function deliver(from: Screen, ...to: Screen[]) {
  const payloads = from.take();
  for (const screen of to) for (const payload of payloads) screen.store.receive(payload);
}

function rawEntry(overrides: Payload = {}): Payload {
  return {
    key: 'name',
    n: 5,
    c: 'client-x',
    u: 'user-x',
    value: 'X',
    base: 'A',
    seen: [],
    ...overrides,
  };
}

function rawPayload(overrides: Payload = {}): Payload {
  return {
    path: PATH,
    c: 'client-x',
    u: 'user-x',
    entries: [],
    cleared: [],
    typing: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('入力の共有', () => {
  test('入力した内容が，同じ画面を開いている人に欄単位で届く', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    b.store.setValue('memo', 'Y');
    deliver(a, b);
    deliver(b, a);
    for (const screen of [a, b]) {
      expect(screen.value('name')).toBe('X');
      expect(screen.value('memo')).toBe('Y');
    }
  });

  test('続けた入力は間隔ごとにまとめ，最後の内容だけを 1 通で送る', () => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    a.store.setValue('name', 'XY');
    vi.advanceTimersByTime(FORM_SHARE_SEND_INTERVAL_MS - 1);
    expect(a.sent).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(a.sent).toHaveLength(1);
    expect(a.sent[0].entries).toEqual([
      expect.objectContaining({ key: 'name', value: 'XY', base: 'A' }),
    ]);
  });

  test('同じ欄は後から入力した方になり，行き違いでも全員が同じ値に落ち着く', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    const c = openScreen('uc');
    a.store.setValue('name', 'X');
    deliver(a, b, c);
    b.store.setValue('name', 'Y');
    deliver(b, a, c);
    expect([a.value(), b.value(), c.value()]).toEqual(['Y', 'Y', 'Y']);

    // 同時に入力し，c には逆の順で届く
    a.store.setValue('name', 'P');
    b.store.setValue('name', 'Q');
    const fromA = a.take();
    const fromB = b.take();
    fromA.forEach(b.store.receive);
    fromB.forEach(a.store.receive);
    [...fromB, ...fromA].forEach(c.store.receive);
    expect(new Set([a.value(), b.value(), c.value()]).size).toBe(1);
    expect(['P', 'Q']).toContain(a.value());
  });

  test('後から開いた人には，開いている人の画面から（本人が離れた後でも）今の内容を渡す', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    deliver(a, b);
    const late = openScreen('uc');
    b.store.sendAll();
    deliver(b, late);
    expect(late.value()).toBe('X');
    expect(late.entry()?.u).toBe('ua');
  });

  test('参加していない間（connect していない）は送らず，受け取りはできる', () => {
    const viewer = openScreen('v', { readOnly: true });
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    deliver(a, viewer);
    expect(viewer.value()).toBe('X');
    viewer.store.sendAll();
    expect(viewer.take()).toEqual([]);
  });

  test('connect を終えると，たまっている入力を送ってから止まる', () => {
    const store = createSharedFormStore({ parseValue: parseText });
    const send = vi.fn();
    store.open(PATH);
    const disconnect = store.connect({ userId: 'ua', send });
    store.setSaved(new Map([['name', 'A']]));
    store.setValue('name', 'X');
    disconnect();
    expect(send).toHaveBeenCalledTimes(1);
    store.setValue('name', 'Y');
    vi.advanceTimersByTime(10_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('別の画面に変わったら前の画面の内容を捨て，前の画面あての内容も受け取らない', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    b.store.setValue('memo', 'Y');
    a.store.open('/o/org/players/2/edit');
    expect(a.store.getSnapshot().entries.size).toBe(0);
    expect(a.store.getSnapshot().saved.size).toBe(0);
    // 切り替える前の入力は，前の画面あてに送り終えている
    expect(a.sent.map((p) => p.path)).toEqual([PATH]);
    a.save({ name: 'A2', memo: 'M2' });
    deliver(b, a);
    expect(a.value('memo')).toBe('M2');
  });

  test('変更を購読でき，解除すると届かない', () => {
    const a = openScreen('ua');
    const listener = vi.fn();
    const unsubscribe = a.store.subscribe(listener);
    a.store.setValue('name', 'X');
    expect(readSharedValue(listener.mock.lastCall![0], 'name')).toBe('X');
    unsubscribe();
    listener.mockClear();
    a.store.setValue('name', 'Y');
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('受け取った内容の検証', () => {
  test.each<[string, unknown]>([
    ['null', null],
    ['文字列', 'x'],
    ['配列', []],
    ['別の画面', rawPayload({ path: '/other', entries: [rawEntry()] })],
    ['画面の ID なし', rawPayload({ c: undefined, entries: [rawEntry()] })],
    ['利用者 ID なし', rawPayload({ u: 1, entries: [rawEntry()] })],
    ['画面の ID が長すぎる', rawPayload({ c: 'c'.repeat(65), entries: [rawEntry()] })],
    [
      'entries が配列でない',
      rawPayload({ entries: { 0: rawEntry() }, cleared: 'x', dropped: 1, typing: {} }),
    ],
    ['欄が null', rawPayload({ entries: [null, 'x', 1] })],
    ['番号が文字列', rawPayload({ entries: [rawEntry({ n: '5' })] })],
    ['番号が小数', rawPayload({ entries: [rawEntry({ n: 1.5 })] })],
    ['番号が 0', rawPayload({ entries: [rawEntry({ n: 0 })] })],
    ['番号が NaN', rawPayload({ entries: [rawEntry({ n: NaN })] })],
    ['番号が大きすぎる', rawPayload({ entries: [rawEntry({ n: Number.MAX_SAFE_INTEGER })] })],
    ['欄の名前なし', rawPayload({ entries: [rawEntry({ key: '' })] })],
    ['欄の名前が長すぎる', rawPayload({ entries: [rawEntry({ key: 'k'.repeat(301) })] })],
    ['入力した人の ID なし', rawPayload({ entries: [rawEntry({ u: null })] })],
    ['値の形が違う', rawPayload({ entries: [rawEntry({ value: { a: 1 } })] })],
    ['始めたときの値の形が違う', rawPayload({ entries: [rawEntry({ base: 3 })] })],
    ['2000 文字を超える', rawPayload({ entries: [rawEntry({ value: 'x'.repeat(2001) })] })],
    [
      '終わりの種類が違う',
      rawPayload({ cleared: [{ key: 'name', n: 9, c: 'client-x', kind: 'other', seen: [] }] }),
    ],
  ])('形の違うもの（%s）は無視する', (_label, raw) => {
    const a = openScreen('ua');
    a.store.setValue('name', 'mine');
    const before = a.store.getSnapshot();
    expect(() => a.store.receive(raw)).not.toThrow();
    expect(a.store.getSnapshot()).toEqual(before);
  });

  test('2000 文字ちょうどは受け取る', () => {
    const a = openScreen('ua');
    a.store.receive(rawPayload({ entries: [rawEntry({ value: 'x'.repeat(2000) })] }));
    expect(a.value()).toBe('x'.repeat(2000));
  });

  test('1 通で受け取る欄の数は 500 まで', () => {
    const a = openScreen('ua');
    const entries = Array.from({ length: 501 }, (_, i) => rawEntry({ key: `k${i}` }));
    a.store.receive(rawPayload({ entries, typing: entries.map((e) => e.key) }));
    expect(FORM_SHARE_MAX_FIELDS).toBe(500);
    expect(a.store.getSnapshot().entries.size).toBe(500);
    expect(a.store.getSnapshot().typing.size).toBe(500);
  });

  test('形の違う欄が混ざっていても，正しい欄は受け取る', () => {
    const a = openScreen('ua');
    a.store.receive(
      rawPayload({ entries: [rawEntry({ n: -1 }), rawEntry({ key: 'memo', base: 'M' })] }),
    );
    expect(a.value('name')).toBe('A');
    expect(a.value('memo')).toBe('X');
  });

  test('自分の画面の ID を名乗る内容は受け取らない', () => {
    const a = openScreen('ua');
    a.store.receive(rawPayload({ c: a.store.clientId, entries: [rawEntry()] }));
    expect(a.value()).toBe('A');
  });

  test('番号の上限いっぱいの入力が届いた後も，自分の入力は相手に届く', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    // 受け取れる一番大きい番号を探す（検証の上限の値そのものには依存しない）
    let low = 1;
    let high = Number.MAX_SAFE_INTEGER;
    const accepts = (n: number) => {
      const probe = openScreen('up');
      probe.store.receive(rawPayload({ entries: [rawEntry({ n })] }));
      return probe.value() === 'X';
    };
    while (low < high) {
      const middle = Math.floor(low + (high - low) / 2) + 1;
      if (accepts(middle)) low = middle;
      else high = middle - 1;
    }
    a.store.receive(rawPayload({ entries: [rawEntry({ n: low })] }));
    a.store.setValue('memo', 'mine');
    deliver(a, b);
    expect(b.value('memo')).toBe('mine');
  });
});

describe('条件 1: 送るのは，変わっている入力と終わった番号だけ', () => {
  test('変わっていない欄・元に戻した欄の入力は送らない（元に戻したことは終わった番号で送る）', () => {
    const a = openScreen('ua');
    a.store.sendAll();
    expect(a.take()).toEqual([]);
    a.store.setValue('name', 'X');
    a.store.setValue('name', 'A');
    const [payload] = a.take();
    expect(payload.entries).toEqual([]);
    expect(payload.cleared).toEqual([expect.objectContaining({ key: 'name' })]);
  });

  test('保存で確定した（取り直し待ちの）入力も，変わっていないので送らない', () => {
    const a = openScreen('ua', { isPlainValue: () => false });
    a.store.setValue('name', 'X');
    a.store.markSaved(a.store.collectDirty());
    a.take();
    a.store.sendAll();
    const [payload] = a.take();
    expect(payload.entries).toEqual([]);
    expect(a.value()).toBe('X');
  });

  test('値が始めたときと同じ入力は，受け取っても無視する', () => {
    const a = openScreen('ua');
    a.store.receive(rawPayload({ entries: [rawEntry({ value: 'Z', base: 'Z' })] }));
    expect(a.value()).toBe('A');
    expect(a.entry()).toBeUndefined();
  });
});

describe('条件 2・3: 自分の未保存の入力が消えるとき・残るとき', () => {
  test('保存済みの値と同じになったら消える（欄は無くなっていないので false）', () => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    expect(a.save({ name: 'X', memo: 'M' })).toBe(false);
    expect(a.entry()).toBeUndefined();
    expect(a.value()).toBe('X');
  });

  test('別の値が保存されても残り，始めたときの値は変わらない', () => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    expect(a.save({ name: 'B', memo: 'M2' })).toBe(false);
    expect(a.value('name')).toBe('X');
    expect(a.store.expectedValue('name')).toBe('A');
    // 変えていない欄は最新に合わせる
    expect(a.value('memo')).toBe('M2');
  });

  test('対象が無くなったことに相手が先に気付いて全部送り直しても，自分の取り直しで気付ける', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    deliver(a, b);
    // b だけが先に取り直し，人の出入りで今の内容を全部送り直す
    expect(b.save({ memo: 'M' })).toBe(false);
    b.store.sendAll();
    deliver(b, a);
    expect(a.value()).toBe('X');
    expect(a.save({ memo: 'M' })).toBe(true);
  });

  test('対象が無くなったら消え，setSaved が true を返す．相手の入力だけなら false', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    deliver(a, b);
    expect(a.save({ memo: 'M' })).toBe(true);
    expect(a.entry()).toBeUndefined();
    expect(b.save({ memo: 'M' })).toBe(false);
    expect(b.entry()).toBeUndefined();
  });

  test('相手が見たうえで保存したら消える', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    deliver(a, b);
    b.store.markSaved(b.store.collectDirty());
    deliver(b, a);
    expect(a.entry()).toBeUndefined();
    expect(a.value()).toBe('X');
    expect(a.store.collectDirty()).toEqual([]);
  });

  test('相手が見たうえで上書きしたら，知らせずに置き換わる', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    deliver(a, b);
    vi.advanceTimersByTime(FORM_SHARE_DELIVERY_MS * 5);
    b.store.setValue('name', 'Y');
    deliver(b, a);
    expect(a.value()).toBe('Y');
    expect(a.store.getSnapshot().overwritten.size).toBe(0);
  });

  test.each([
    ['1 秒未満なら知らせない', FORM_SHARE_DELIVERY_MS - 1, false],
    ['1 秒以上なら知らせる', FORM_SHARE_DELIVERY_MS, true],
  ])('届いていない入力がより新しい入力に置き換わったとき，%s', (_label, elapsed, noticed) => {
    let time = 100;
    const a = openScreen('ua', { now: () => time });
    const b = openScreen('ub', { now: () => time });
    a.store.setValue('name', 'X');
    a.take(); // 届かなかった
    vi.advanceTimersByTime(elapsed);
    time += 50;
    b.store.setValue('name', 'Y');
    deliver(b, a);
    expect(a.value()).toBe('Y');
    expect(a.store.getSnapshot().overwritten.has('name')).toBe(noticed);
    // 入力し直したら知らせは消える
    a.store.setValue('name', 'Z');
    expect(a.store.getSnapshot().overwritten.size).toBe(0);
  });

  test.each(['保存', '破棄'] as const)(
    '見られていない自分の入力は，相手の%sが届いても新しい番号で残り，保存時に衝突になる',
    (kind) => {
      let time = 100;
      const a = openScreen('ua', { now: () => time });
      const b = openScreen('ub', { now: () => time });
      a.store.setValue('name', 'X');
      const before = a.entry()!;
      a.take(); // 届かなかった
      time = 200;
      b.store.setValue('name', 'Y');
      if (kind === '保存') b.store.markSaved(b.store.collectDirty());
      else b.store.discard(['name']);
      // 入力自体は届かず，終わったことだけが届く
      const cleared = b.take().map((p) => ({ ...p, entries: [] }));
      cleared.forEach(a.store.receive);

      expect(a.value()).toBe('X');
      expect(a.entry()!.n).toBeGreaterThan(before.n);
      if (kind === '保存') a.save({ name: 'Y', memo: 'M' });
      expect(a.value()).toBe('X');
      expect(a.store.expectedValue('name')).toBe('A');
      // 付け直した番号で，相手にも届く
      deliver(a, b);
      expect(b.value()).toBe('X');
    },
  );

  test('見られていない自分の入力は，保存済みの値と同じ入力が届いても新しい番号で残る', () => {
    let time = 100;
    const a = openScreen('ua', { now: () => time });
    a.store.setValue('name', 'X');
    a.take();
    const before = a.entry()!;
    a.save({ name: 'Y', memo: 'M' });
    time = 200;
    a.store.receive(rawPayload({ entries: [rawEntry({ n: 150, value: 'Y' })] }));
    expect(a.value()).toBe('X');
    expect(a.entry()!.n).toBeGreaterThan(150);
    expect(a.entry()!.n).toBeGreaterThan(before.n);
    expect(a.store.expectedValue('name')).toBe('A');
    expect(a.store.getSnapshot().overwritten.size).toBe(0);
  });

  test('自分の入力が，相手の破棄より新しければ残る', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    b.store.setValue('name', 'Y');
    deliver(b, a);
    b.store.discard(['name']);
    const cleared = b.take();
    a.store.setValue('name', 'X');
    a.store.setValue('name', 'XX');
    cleared.forEach(a.store.receive);
    expect(a.value()).toBe('XX');
    deliver(a, b);
    expect(b.value()).toBe('XX');
  });
});

describe('条件 4: 終わった番号以前の入力は復活しない', () => {
  test.each(['保存', '破棄', '元に戻す'] as const)(
    '%sの後に，古い入力がだれから届いても復活しない',
    (kind) => {
      const a = openScreen('ua');
      const b = openScreen('ub');
      const c = openScreen('uc');
      a.store.setValue('name', 'X');
      const old = a.take();
      old.forEach(b.store.receive);
      old.forEach(c.store.receive);
      c.store.sendAll();
      const relayed = c.take();

      if (kind === '保存') a.store.markSaved(a.store.collectDirty());
      else if (kind === '破棄') a.store.discard(['name']);
      else a.store.revert('name');
      deliver(a, b);
      const expected = kind === '保存' ? 'X' : 'A';
      for (const screen of [a, b]) {
        [...old, ...relayed].forEach(screen.store.receive);
        expect(screen.value()).toBe(expected);
        expect(screen.store.collectDirty()).toEqual([]);
      }
    },
  );

  test('後から開いた人にも終わった番号が渡り，遅れて届いた入力は出ない', () => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    const old = a.take();
    a.store.discard(['name']);
    a.take();
    const late = openScreen('ul');
    a.store.sendAll();
    deliver(a, late);
    old.forEach(late.store.receive);
    expect(late.value()).toBe('A');
  });

  test('終わった後の新しい入力は受け取る', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    deliver(a, b);
    a.store.discard(['name']);
    deliver(a, b);
    a.store.setValue('name', 'X2');
    deliver(a, b);
    expect(b.value()).toBe('X2');
  });
});

describe('条件 5: 番号', () => {
  test('now() が 0 なら，見たことのある最大の番号 + 1', () => {
    const a = openScreen('ua');
    a.store.receive(rawPayload({ entries: [rawEntry({ key: 'memo', base: 'M', n: 41 })] }));
    a.store.setValue('name', 'X');
    expect(a.entry()!.n).toBe(42);
  });

  test('終わった番号（cleared）で見た番号も数える', () => {
    const a = openScreen('ua');
    a.store.receive(
      rawPayload({ cleared: [{ key: 'memo', n: 70, c: 'client-x', kind: 'discarded', seen: [] }] }),
    );
    a.store.setValue('name', 'X');
    expect(a.entry()!.n).toBe(71);
  });

  test('now() より小さくならず，now() が進まなくても増える', () => {
    const a = openScreen('ua', { now: () => 1000 });
    a.store.setValue('name', 'X');
    expect(a.entry()!.n).toBe(1000);
    a.store.setValue('name', 'XY');
    expect(a.entry()!.n).toBe(1001);
  });

  test('開き直した後の入力は，viewer に残る前の自分の入力より新しい', () => {
    let time = 1000;
    const viewer = openScreen('v', { readOnly: true });
    const before = openScreen('ua', { now: () => time });
    before.store.setValue('name', 'old');
    before.store.setValue('name', 'old2');
    deliver(before, viewer);
    time = 2000;
    const after = openScreen('ua', { now: () => time });
    after.store.setValue('name', 'new');
    deliver(after, viewer);
    expect(viewer.value()).toBe('new');
  });
});

describe('番号の上限（今の時刻 + 5 分）', () => {
  const NOW = 1_800_000_000_000;
  const LIMIT = NOW + 5 * 60_000;
  /** 送り直しまで含めて，自分の入力が相手に届くまでの時間の上限 */
  const RESEND_MS = 10_000;

  beforeEach(() => {
    vi.setSystemTime(NOW);
  });

  const open = (userId: string) => openScreen(userId, { now: () => Date.now() });

  test.each([
    ['上限ちょうど', LIMIT],
    ['上限の 1 つ手前', LIMIT - 1],
  ])('%sの番号が届いた後，同じ欄へ続けて 2 回入力しても相手に届く', (_label, n) => {
    const a = open('ua');
    const b = open('ub');
    for (const screen of [a, b]) screen.store.receive(rawPayload({ entries: [rawEntry({ n })] }));
    expect([a.value(), b.value()]).toEqual(['X', 'X']);

    a.store.setValue('name', '1 回目');
    const first = a.entry()!.n;
    a.store.setValue('name', '2 回目');
    // 同じ欄で自分が付ける番号は必ず増える
    expect(first).toBeGreaterThan(n);
    expect(a.entry()!.n).toBeGreaterThan(first);

    deliver(a, b);
    vi.advanceTimersByTime(RESEND_MS);
    deliver(a, b);
    expect([a.value(), b.value()]).toEqual(['2 回目', '2 回目']);

    // 相手の続きの入力も，自分の別の欄の入力も届く
    b.store.setValue('name', '返事');
    a.store.setValue('memo', 'メモ');
    for (let i = 0; i < 2; i++) {
      deliver(b, a);
      deliver(a, b);
      vi.advanceTimersByTime(RESEND_MS);
    }
    expect([a.value(), b.value()]).toEqual(['返事', '返事']);
    expect(b.value('memo')).toBe('メモ');
  });

  test.each<[string, (screen: Screen) => void]>([
    ['元の値へ戻した', (screen) => screen.store.setValue('name', 'A')],
    [
      '入力してから破棄した',
      (screen) => {
        screen.store.setValue('name', '自分');
        screen.store.discard(['name']);
      },
    ],
  ])('上限の番号が届いた欄を%sことも相手に届く', (_label, end) => {
    const a = open('ua');
    const b = open('ub');
    for (const screen of [a, b])
      screen.store.receive(rawPayload({ entries: [rawEntry({ n: LIMIT })] }));
    end(a);
    deliver(a, b);
    vi.advanceTimersByTime(RESEND_MS);
    deliver(a, b);
    expect([a.value(), b.value()]).toEqual(['A', 'A']);
  });

  test('5 分を超えて先の番号は，入力も終わった番号も無視し，自分の番号にも影響しない', () => {
    const a = open('ua');
    a.store.receive(rawPayload({ entries: [rawEntry({ n: LIMIT + 1 })] }));
    a.store.receive(
      rawPayload({
        cleared: [{ key: 'name', n: LIMIT + 1, c: 'client-x', kind: 'discarded', seen: [] }],
      }),
    );
    expect(a.value()).toBe('A');
    a.store.setValue('name', '自分');
    expect(a.entry()!.n).toBe(NOW);
    expect(a.store.collectDirty()).toHaveLength(1);
  });

  test('時刻が進めば，その時点の 5 分先まで受け取る', () => {
    const a = open('ua');
    vi.advanceTimersByTime(1);
    a.store.receive(rawPayload({ entries: [rawEntry({ n: LIMIT + 1 })] }));
    expect(a.value()).toBe('X');
  });
});

describe('条件 6: 別の対象の入力は重ならない', () => {
  // 値は「対象:内容」．対象が同じときだけ重ねる
  const appliesTo = (_key: string, base: unknown, saved: unknown) =>
    String(base).split(':')[0] === String(saved).split(':')[0];

  test('受信で重ねない', () => {
    const a = openScreen('ua', { appliesTo, saved: { name: 'm2:A' } });
    a.store.receive(rawPayload({ entries: [rawEntry({ value: 'm1:X', base: 'm1:A' })] }));
    expect(a.value()).toBe('m2:A');
    a.store.receive(rawPayload({ entries: [rawEntry({ n: 6, value: 'm2:X', base: 'm2:B' })] }));
    expect(a.value()).toBe('m2:X');
  });

  test('setSaved で対象が替わったら消し，自分の入力なら true を返す', () => {
    const a = openScreen('ua', { appliesTo, saved: { name: 'm1:A' } });
    const b = openScreen('ub', { appliesTo, saved: { name: 'm1:A' } });
    a.store.setValue('name', 'm1:X');
    deliver(a, b);
    expect(a.save({ name: 'm2:A' })).toBe(true);
    expect(b.save({ name: 'm2:A' })).toBe(false);
    expect([a.value(), b.value()]).toEqual(['m2:A', 'm2:A']);
  });
});

describe('条件 7・8: 確かめられなかった入力の片付け', () => {
  /** a の入力が b（編集者または viewer）に届いた状態 */
  function setup(readOnly: boolean) {
    const a = openScreen('ua');
    const b = openScreen('ub', { readOnly });
    a.store.setValue('name', 'X');
    deliver(a, b);
    vi.advanceTimersByTime(1000);
    return { a, b };
  }

  test('見るだけの画面では，確かめられなかった入力を消す', () => {
    const { b } = setup(true);
    b.store.dropUnconfirmed(performance.now(), true);
    expect(b.value()).toBe('A');
  });

  test('見るだけの画面でも，残った人から同じ入力が届いていれば残す', () => {
    const { a, b } = setup(true);
    const since = performance.now();
    a.store.sendAll();
    deliver(a, b);
    b.store.dropUnconfirmed(since, true);
    expect(b.value()).toBe('X');
  });

  test('見るだけの画面では，確かめられなかった終わった番号も消し，残った人の入力を受け取れる', () => {
    const viewer = openScreen('v', { readOnly: true });
    viewer.store.receive(
      rawPayload({ cleared: [{ key: 'name', n: 100, c: 'gone', kind: 'discarded', seen: [] }] }),
    );
    const remaining = rawPayload({ entries: [rawEntry({ n: 50 })] });
    viewer.store.receive(remaining);
    expect(viewer.value()).toBe('A');
    vi.advanceTimersByTime(1000);
    viewer.store.dropUnconfirmed(performance.now(), true);
    viewer.store.receive(remaining);
    expect(viewer.value()).toBe('X');
  });

  test('編集者の画面では引き継ぎ，始めたときの値が今の保存済みの値と違うものだけを消して dropped で伝える', () => {
    const { a, b } = setup(false);
    a.store.setValue('memo', 'N');
    deliver(a, b);
    const c = openScreen('uc');
    b.store.sendAll();
    deliver(b, c);
    const stamp = b.entry()!;
    b.save({ name: 'B', memo: 'M' });
    c.save({ name: 'B', memo: 'M' });
    vi.advanceTimersByTime(1000);
    b.store.dropUnconfirmed(performance.now(), false);
    expect(b.value('name')).toBe('B');
    expect(b.value('memo')).toBe('N');
    const payloads = b.take();
    expect(payloads).toEqual([
      expect.objectContaining({ path: PATH, dropped: [{ key: 'name', n: stamp.n, c: stamp.c }] }),
    ]);
    payloads.forEach(c.store.receive);
    expect(c.value('name')).toBe('B');
    expect(c.value('memo')).toBe('N');

    // 入力した本人の画面からは消えず，送り直せば受け取れる
    a.save({ name: 'B', memo: 'M' });
    payloads.forEach(a.store.receive);
    expect(a.value('name')).toBe('X');
    a.store.sendAll();
    deliver(a, b);
    expect(b.value('name')).toBe('X');
  });

  test.each([true, false])('自分の入力は消さない（見るだけ: %s）', (isReadOnly) => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    a.save({ name: 'B', memo: 'M' });
    vi.advanceTimersByTime(1000);
    a.store.dropUnconfirmed(performance.now(), isReadOnly);
    expect(a.value()).toBe('X');
  });

  test('番号が違う dropped・形の違う dropped では消さない', () => {
    const { b } = setup(false);
    const { n, c } = b.entry()!;
    b.store.receive(
      rawPayload({
        dropped: [{ key: 'name', n: n + 1, c }, { key: 'name', n, c: 'other' }, { n, c }, null],
      }),
    );
    expect(b.value()).toBe('X');
    b.store.receive(rawPayload({ dropped: [{ key: 'name', n, c }] }));
    expect(b.value()).toBe('A');
  });
});

describe('破棄・元に戻す・keepValue', () => {
  test('破棄すると，ほかの画面からも消える', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    deliver(a, b);
    a.store.discard(['name']);
    deliver(a, b);
    expect([a.value(), b.value()]).toEqual(['A', 'A']);
  });

  test('いなくなったはずの人の入力を破棄しても，本人の画面に残っていれば本人の入力は残る', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    deliver(a, b);
    b.store.discard(['name']);
    expect(b.value()).toBe('A');
    deliver(b, a);
    expect(a.value()).toBe('X');
    deliver(a, b);
    expect(b.value()).toBe('X');
  });

  test('他人の入力を元の値に戻すと（revert・入力し直し），全画面から消えて相手の値に戻らない', () => {
    for (const how of ['revert', 'setValue'] as const) {
      const a = openScreen('ua');
      const b = openScreen('ub');
      const c = openScreen('uc');
      a.store.setValue('name', 'X');
      deliver(a, b, c);
      if (how === 'revert') b.store.revert('name');
      else b.store.setValue('name', 'A');
      deliver(b, a, c);
      deliver(a, b, c);
      for (const screen of [a, b, c]) screen.store.sendAll();
      deliver(a, b, c);
      deliver(b, a, c);
      deliver(c, a, b);
      expect([a.value(), b.value(), c.value()]).toEqual(['A', 'A', 'A']);
    }
  });

  test('入力の無い欄の revert は何もしない', () => {
    const a = openScreen('ua');
    a.store.revert('name');
    expect(a.take()).toEqual([]);
  });

  test('元に戻した欄は，以後ほかの人の保存に合わせる', () => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    a.store.setValue('name', 'A');
    a.save({ name: 'B', memo: 'M' });
    expect(a.value()).toBe('B');
    expect(a.store.collectDirty()).toEqual([]);
  });

  test('keepValue は，渡した base から変えた自分の入力として残し，ほかの人にも送る', () => {
    const a = openScreen('ua', { saved: { name: 'B' } });
    const b = openScreen('ub', { saved: { name: 'B' } });
    a.store.keepValue('name', 'A', 'B');
    expect(a.value()).toBe('A');
    expect(a.entry()).toMatchObject({ c: a.store.clientId, u: 'ua', base: 'B' });
    expect(a.store.expectedValue('name')).toBe('B');
    vi.advanceTimersByTime(FORM_SHARE_SEND_INTERVAL_MS);
    a.sent.forEach(b.store.receive);
    expect(b.value()).toBe('A');
  });
});

describe('保存と衝突', () => {
  test('保存すると，全画面で保存した値になり，未保存の入力が無くなる（ほかの人の入力も一緒に保存する）', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    b.store.setValue('memo', 'N');
    deliver(a, b);
    const submitted = b.store.collectDirty();
    expect(submitted.map(({ key, value }) => [key, value]).sort()).toEqual([
      ['memo', 'N'],
      ['name', 'X'],
    ]);
    b.store.markSaved(submitted);
    deliver(b, a);
    for (const screen of [a, b]) {
      expect([screen.value('name'), screen.value('memo')]).toEqual(['X', 'N']);
      expect([...screen.store.getSnapshot().entries.values()].filter(isDirtyEntry)).toEqual([]);
    }
  });

  test('collectDirty は，たまっている入力を先に送る', () => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    a.store.collectDirty();
    expect(a.sent).toHaveLength(1);
  });

  test('保存の間に続けて入力した分は残り，保存した値からの変更になる', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    const submitted = a.store.collectDirty();
    a.store.setValue('name', 'XY');
    a.store.markSaved(submitted);
    deliver(a, b);
    expect([a.value(), b.value()]).toEqual(['XY', 'XY']);
    expect(a.store.expectedValue('name')).toBe('X');
    a.save({ name: 'X', memo: 'M' });
    expect(a.value()).toBe('XY');
  });

  test('1 回目は始めたときの値，知らせた後の 2 回目は知らせた値を変える前の値として渡す', () => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    a.save({ name: 'B', memo: 'M' });
    expect(a.store.expectedValue('name')).toBe('A');
    a.store.markConflicts(new Map([['name', 'B']]));
    expect(a.store.getSnapshot().conflicts).toEqual(new Map([['name', 'B']]));
    expect(a.value()).toBe('X');
    expect(a.store.expectedValue('name')).toBe('B');
    a.store.markSaved(a.store.collectDirty());
    expect(a.store.getSnapshot().conflicts.size).toBe(0);
    expect(a.value()).toBe('X');
  });

  test('知らせた後に始めたときの値へ戻すと，知らせた値からの変更として保存に出し，相手にも届く', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    for (const screen of [a, b]) screen.save({ name: 'B', memo: 'M' });
    a.store.markConflicts(new Map([['name', 'B']]));

    a.store.setValue('name', 'A');

    expect(a.store.collectDirty()).toEqual([expect.objectContaining({ key: 'name', value: 'A' })]);
    expect(a.store.expectedValue('name')).toBe('B');
    deliver(a, b);
    expect([a.value(), b.value()]).toEqual(['A', 'A']);
    // 取り直しても残る
    a.save({ name: 'B', memo: 'M' });
    expect(a.value()).toBe('A');
  });

  test('知らせた後に，知らせた値と同じ内容にしたら，再びぶつからず，取り直すと入力も衝突の表示も残らない', () => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    a.save({ name: 'B', memo: 'M' });
    a.store.markConflicts(new Map([['name', 'B']]));
    a.store.setValue('name', 'B');
    expect(a.store.expectedValue('name')).toBe('B');
    a.save({ name: 'B', memo: 'M' });
    expect(a.value()).toBe('B');
    expect(a.store.collectDirty()).toEqual([]);
    expect(a.store.getSnapshot().conflicts.size).toBe(0);
  });

  test('入力を取り消したら，衝突の表示も消える', () => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    a.store.markConflicts(new Map([['name', 'B']]));
    a.store.discard(['name']);
    expect(a.store.getSnapshot().conflicts.size).toBe(0);
    expect(a.store.expectedValue('name')).toBe('A');
  });

  test('related（入力していない欄）の衝突は取り直しで消えず，次の保存で消える', () => {
    const a = openScreen('ua');
    a.store.setValue('name', 'X');
    a.store.markConflicts(
      new Map([
        ['name', 'B'],
        ['memo', 'M2'],
      ]),
      ['memo'],
    );
    a.save({ name: 'B', memo: 'M2' });
    expect([...a.store.getSnapshot().conflicts.keys()].sort()).toEqual(['memo', 'name']);
    expect(a.store.expectedValue('memo')).toBe('M2');
    a.store.markSaved(a.store.collectDirty());
    expect(a.store.getSnapshot().conflicts.size).toBe(0);
  });

  test('related でない，入力の無い欄の衝突は取り直しで消える', () => {
    const a = openScreen('ua');
    a.store.markConflicts(new Map([['memo', 'M2']]));
    a.save({ name: 'A', memo: 'M2' });
    expect(a.store.getSnapshot().conflicts.size).toBe(0);
  });

  test('isPlainValue が false の欄は，取り直すまで入力した値を出し続け，取り直したら保存済みの値になる', () => {
    const options = {
      isPlainValue: () => false,
      isSettled: (_key: string, value: unknown, saved: unknown) => saved === `id:${String(value)}`,
    };
    const a = openScreen('ua', options);
    const b = openScreen('ub', options);
    a.store.setValue('name', 'X');
    deliver(a, b);
    a.store.markSaved(a.store.collectDirty());
    deliver(a, b);
    for (const screen of [a, b]) {
      expect(screen.value()).toBe('X');
      expect(screen.store.collectDirty()).toEqual([]);
      expect(screen.save({ name: 'id:X', memo: 'M' })).toBe(false);
      expect(screen.value()).toBe('id:X');
    }
  });
});

describe('日本語入力の変換', () => {
  test('変換中は自分の画面だけに出し，確定してから送る（入力中であることは知らせる）', () => {
    const a = openScreen('ua');
    a.store.startComposition('name');
    a.store.setValue('name', 'か');
    a.store.setValue('name', 'かる');
    expect(a.value()).toBe('かる');
    vi.advanceTimersByTime(FORM_SHARE_SEND_INTERVAL_MS);
    expect(a.sent).toHaveLength(1);
    expect(a.sent[0]).toMatchObject({ entries: [], typing: ['name'] });
    a.store.setValue('name', '歌留多');
    a.store.endComposition('name');
    vi.advanceTimersByTime(FORM_SHARE_SEND_INTERVAL_MS);
    expect(a.sent.at(-1)!.entries).toEqual([expect.objectContaining({ value: '歌留多' })]);
  });

  test('変換中に届いた入力は表示に反映せず，何も変えずに終えたら反映する', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.startComposition('name');
    b.store.setValue('name', 'Y');
    deliver(b, a);
    expect(a.value()).toBe('A');
    a.store.endComposition('name');
    expect(a.value()).toBe('Y');
  });

  test('変換中に届いた入力より，確定した自分の入力が後になる', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.startComposition('name');
    a.store.setValue('name', 'か');
    b.store.setValue('name', 'Y');
    deliver(b, a);
    a.store.endComposition('name');
    deliver(a, b);
    expect([a.value(), b.value()]).toEqual(['か', 'か']);
  });

  test('変換中にほかの人が別の値で保存していたら，確定した入力の保存は衝突になる', () => {
    const a = openScreen('ua');
    a.store.startComposition('name');
    a.store.setValue('name', 'Aか');
    // 画面には A を元にした入力が出たままで，B に変わったことは見えない
    a.save({ name: 'B', memo: 'M' });
    expect(a.value()).toBe('Aか');
    a.store.endComposition('name');
    expect(a.value()).toBe('Aか');
    expect(a.store.expectedValue('name')).toBe('A');
  });

  describe('変換を始めたときに，ほかの人の入力（Y）が出ていた', () => {
    /** b が Y と入力し，a がその続きを変換している */
    function startAfterOther() {
      const a = openScreen('ua');
      const b = openScreen('ub');
      b.store.setValue('name', 'Y');
      deliver(b, a);
      a.store.startComposition('name');
      a.store.setValue('name', 'Yか');
      return { a, b };
    }

    test.each([
      ['保存の知らせだけが届いた', false],
      ['取り直しまで済んだ', true],
    ])('そのまま保存された（%s）なら，見たうえでの入力なので衝突にしない', (_label, refetched) => {
      const { a, b } = startAfterOther();
      b.store.markSaved(b.store.collectDirty());
      deliver(b, a);
      if (refetched) a.save({ name: 'Y', memo: 'M' });
      expect(a.value()).toBe('Yか');
      a.store.endComposition('name');
      expect(a.value()).toBe('Yか');
      expect(a.store.expectedValue('name')).toBe('Y');
      expect(a.store.collectDirty()).toHaveLength(1);
    });

    test('元に戻されたら，保存済みの値からの変更になる', () => {
      const { a, b } = startAfterOther();
      b.store.setValue('name', 'A');
      deliver(b, a);
      a.store.endComposition('name');
      expect(a.value()).toBe('Yか');
      expect(a.store.expectedValue('name')).toBe('A');
      deliver(a, b);
      expect(b.value()).toBe('Yか');
    });

    test('別の値になって保存されたら，見えていなかったので衝突になる', () => {
      const { a, b } = startAfterOther();
      b.store.setValue('name', 'Z');
      b.store.markSaved(b.store.collectDirty());
      deliver(b, a);
      a.save({ name: 'Z', memo: 'M' });
      a.store.endComposition('name');
      expect(a.value()).toBe('Yか');
      expect(a.store.expectedValue('name')).toBe('A');
    });
  });

  test('変換中に別の値が保存され，値を変えずに終わったら，保存された値になり，入力は残らない', () => {
    const a = openScreen('ua');
    a.store.startComposition('name');
    a.store.setValue('name', 'か');
    a.store.setValue('name', 'A');
    a.save({ name: 'B', memo: 'M' });
    a.store.endComposition('name');
    expect(a.value()).toBe('B');
    expect(a.store.collectDirty()).toEqual([]);
  });

  test('変換中に対象が消えたら，その後に変換が終わっても入力にならない', () => {
    const a = openScreen('ua');
    a.store.startComposition('name');
    a.store.setValue('name', 'か');
    a.save({ memo: 'M' });
    a.store.endComposition('name');
    expect(a.value()).toBeUndefined();
    expect(a.store.collectDirty()).toEqual([]);
  });

  test('変換中の欄が無くなったら，変換も終える', () => {
    const a = openScreen('ua');
    a.store.startComposition('name');
    a.store.setValue('name', 'か');
    a.save({ memo: 'M' });
    expect(a.store.getSnapshot().composition).toBeNull();
    expect(a.value()).toBeUndefined();
  });

  test('別の欄の変換の終わりは無視する', () => {
    const a = openScreen('ua');
    a.store.startComposition('name');
    a.store.endComposition('memo');
    expect(a.store.getSnapshot().composition?.key).toBe('name');
  });
});

describe('入力中の表示', () => {
  test('最後の入力から 5 秒で消える（続けて入力すれば延びる）', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    const isTyping = () => b.store.getSnapshot().typing.get('name') ?? [];
    a.store.setValue('name', 'X');
    deliver(a, b);
    expect(isTyping()).toEqual(['ua']);
    vi.advanceTimersByTime(3000);
    a.store.setValue('name', 'XY');
    deliver(a, b);
    vi.advanceTimersByTime(FORM_SHARE_TYPING_MS - 1);
    expect(isTyping()).toEqual(['ua']);
    vi.advanceTimersByTime(1);
    expect(isTyping()).toEqual([]);
  });

  test('開いた人への受け渡し（sendAll）では，入力中にしない', () => {
    const a = openScreen('ua');
    const b = openScreen('ub');
    a.store.setValue('name', 'X');
    a.take();
    a.store.sendAll();
    deliver(a, b);
    expect(b.value()).toBe('X');
    expect(b.store.getSnapshot().typing.size).toBe(0);
  });
});

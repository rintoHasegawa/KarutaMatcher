// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { FORM_SHARE_DELIVERY_MS, FORM_SHARE_TEXT_MAX_LENGTH } from '@/constants/realtime';
import { createSeededRandom } from '@/test-utils/seeded-random';

import { createSharedFormStore, isDirtyEntry, readSharedValue } from './shared-form-store';

const PATH = '/o/org/players/1/edit';

type Payload = Record<string, unknown>;

function parseText(_key: string, value: unknown): unknown {
  return typeof value === 'string' && value.length <= FORM_SHARE_TEXT_MAX_LENGTH
    ? value
    : undefined;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * 乱数の種を固定した模擬実行．切断・再接続・遅延（順の入れ替わり）・開き直しを混ぜる．
 * 人の出入りのときの送り直し・片付けの時刻は useSharedForm と同じ
 */
describe('模擬実行', () => {
  const KEYS = ['name', 'memo'];

  function simulate(seed: number) {
    const random = createSeededRandom(seed);
    const between = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
    const problems: string[] = [];
    const db = new Map(KEYS.map((key) => [key, `${key}0`]));
    const everSaved = new Map(KEYS.map((key) => [key, new Set([`${key}0`])]));
    let inputCount = 0;
    /** 保存の前に送られた内容（保存した後に遅れて届いても復活しないことを確かめるため） */
    const beforeSaving: Payload[] = [];
    let isRecording = false;

    type Client = ReturnType<typeof createClient>;
    const clients: Client[] = [];

    function createClient(userId: string, isReadOnly: boolean) {
      const lag = between(0, 300);
      const store = createSharedFormStore({ parseValue: parseText, now: () => Date.now() - lag });
      const client = {
        userId,
        isReadOnly,
        store,
        online: false,
        closed: false,
        /** つなぎ直すたびに変わる番号（前の接続あての内容・予定を捨てるため） */
        session: 0,
        enteredAt: new Map<string, number>(),
        isSaving: false,
      };
      store.open(PATH);
      if (!isReadOnly)
        store.connect({ userId, send: (payload) => broadcast(client, structuredClone(payload)) });
      return client;
    }

    function later(client: Client, delay: number, action: () => void) {
      const { session } = client;
      setTimeout(() => {
        if (client.online && client.session === session) action();
      }, delay);
    }

    /** 操作の前後を比べ，自分の未保存の入力が知らせなしに消えていないかを見る */
    function guarded(client: Client, label: string, payload: Payload | null, action: () => void) {
      const { store } = client;
      const mine = [...store.getSnapshot().entries].filter(
        ([, entry]) => entry.c === store.clientId && isDirtyEntry(entry),
      );
      action();
      const after = store.getSnapshot();
      const items = [payload?.entries, payload?.cleared].flatMap(
        (list) => (list ?? []) as Payload[],
      );
      for (const [key, entry] of mine) {
        const now = after.entries.get(key);
        if (now && now.c === store.clientId && now.value === entry.value) continue;
        const wasSeen = items.some(
          (item) =>
            item.key === key &&
            (item.seen as { n: number; c: string }[]).some(
              (s) => s.c === entry.c && s.n >= entry.n,
            ),
        );
        const isRecent = Date.now() - (client.enteredAt.get(key) ?? 0) < FORM_SHARE_DELIVERY_MS;
        const isSaved = everSaved.get(key)!.has(entry.value as string);
        if (!wasSeen && !isSaved && !after.overwritten.has(key) && !(now && isRecent)) {
          problems.push(
            `seed ${seed}: ${label} で ${client.userId} の ${key}=${String(entry.value)} が消えた`,
          );
        }
      }
    }

    function broadcast(from: Client, payload: Payload) {
      if (!from.online) return;
      if (isRecording) beforeSaving.push(payload);
      for (const to of clients) {
        if (to === from || !to.online) continue;
        later(to, between(10, 250), () =>
          guarded(to, '受信', payload, () => to.store.receive(structuredClone(payload))),
        );
      }
    }

    function refetch(client: Client, delay: number) {
      later(client, delay, () =>
        guarded(client, '取り直し', null, () => client.store.setSaved(new Map(db))),
      );
    }

    /** 人の出入りの知らせ */
    function announce(hasNew: boolean) {
      for (const client of clients) {
        if (!client.online) continue;
        later(client, between(0, 150), () => {
          if (!client.isReadOnly) {
            if (hasNew) client.store.sendAll();
            later(client, 700, () => client.store.sendAll());
            later(client, 3200, () => client.store.sendAll());
          }
          if (hasNew) return;
          const since = performance.now() + 350;
          later(client, 2500, () =>
            guarded(client, '片付け', null, () =>
              client.store.dropUnconfirmed(since, client.isReadOnly),
            ),
          );
        });
      }
    }

    function goOnline(client: Client) {
      client.online = true;
      client.session += 1;
      client.store.setSaved(new Map(db));
      announce(true);
    }

    function goOffline(client: Client) {
      client.online = false;
      client.isSaving = false;
      announce(false);
    }

    function type(client: Client, key: string) {
      inputCount += 1;
      client.enteredAt.set(key, Date.now());
      client.store.setValue(key, `v${inputCount}`);
    }

    function save(client: Client) {
      if (client.isSaving) return;
      const submitted = client.store.collectDirty();
      if (submitted.length === 0) return;
      const expected = new Map(submitted.map(({ key }) => [key, client.store.expectedValue(key)]));
      client.isSaving = true;
      later(client, between(20, 150), () => {
        const conflicts = submitted.filter(
          ({ key, value }) => db.get(key) !== expected.get(key) && db.get(key) !== value,
        );
        if (conflicts.length === 0) {
          for (const { key, value } of submitted) {
            db.set(key, value as string);
            everSaved.get(key)!.add(value as string);
          }
          for (const other of clients) if (other.online) refetch(other, between(300, 600));
        }
        later(client, between(10, 100), () => {
          client.isSaving = false;
          if (conflicts.length > 0) {
            client.store.markConflicts(new Map(conflicts.map(({ key }) => [key, db.get(key)])));
          } else {
            guarded(client, '保存', null, () => client.store.markSaved(submitted));
          }
        });
      });
    }

    for (const [userId, isReadOnly] of [
      ['e1', false],
      ['e2', false],
      ['v', true],
    ] as const) {
      const client = createClient(userId, isReadOnly);
      clients.push(client);
      goOnline(client);
    }

    for (let step = 0; step < 80; step += 1) {
      const index = between(0, 9) === 0 ? 2 : between(0, 1);
      const client = clients[index];
      const action = random();
      if (action < 0.12) {
        if (client.online) goOffline(client);
        else goOnline(client);
      } else if (action < 0.16) {
        // 開き直す（前の画面は送り終えてから離れる）
        client.store.flush();
        if (client.online) goOffline(client);
        client.closed = true;
        clients[index] = createClient(client.userId, client.isReadOnly);
        goOnline(clients[index]);
      } else if (!client.isReadOnly) {
        const key = KEYS[between(0, KEYS.length - 1)];
        if (action < 0.3) {
          if (client.online) save(client);
        } else if (action < 0.36) {
          const own = client.store.getSnapshot().entries.get(key)?.c === client.store.clientId;
          if (own) client.store.discard([key]);
        } else if (action < 0.4) client.store.revert(key);
        else type(client, key);
      }
      vi.advanceTimersByTime(random() < 0.15 ? between(1000, 5000) : between(0, 500));
    }

    // 全員がつながって落ち着くまで待つ
    isRecording = true;
    for (const client of clients) if (!client.online) goOnline(client);
    vi.advanceTimersByTime(20_000);

    const [e1, e2] = clients;
    const show = (client: Client) =>
      KEYS.map((key) => String(readSharedValue(client.store.getSnapshot(), key))).join();
    if (show(e1) !== show(e2)) problems.push(`seed ${seed}: 食い違い ${show(e1)} / ${show(e2)}`);
    const beforeSave = show(e1);
    isRecording = false;

    // 1 回目で止まっても 2 回目で保存できる
    save(e1);
    vi.advanceTimersByTime(2000);
    save(e1);
    vi.advanceTimersByTime(2000);
    const savedValues = KEYS.map((key) => db.get(key)).join();
    if (savedValues !== beforeSave)
      problems.push(`seed ${seed}: 保存 ${savedValues} / ${beforeSave}`);

    // 保存した後に，つなぎ直し・開き直しがあっても復活しない
    goOffline(e2);
    vi.advanceTimersByTime(4000);
    goOnline(e2);
    const late = createClient('e3', false);
    clients.push(late);
    goOnline(late);
    vi.advanceTimersByTime(20_000);
    for (const client of clients) for (const payload of beforeSaving) client.store.receive(payload);
    for (const client of clients) {
      const dirty = [...client.store.getSnapshot().entries.values()].filter(isDirtyEntry);
      if (dirty.length > 0 || show(client) !== savedValues) {
        problems.push(`seed ${seed}: ${client.userId} で復活 ${show(client)} / ${savedValues}`);
      }
    }
    vi.clearAllTimers();
    return { problems, inputCount };
  }

  test('知らせなしの消失・編集者どうしの食い違い・保存後の復活が起きない', () => {
    const results = Array.from({ length: 150 }, (_, i) => simulate(i + 1));
    expect(results.flatMap((result) => result.problems)).toEqual([]);
    // 模擬実行が空回りしていないこと
    expect(results.reduce((sum, result) => sum + result.inputCount, 0)).toBeGreaterThan(1000);
  }, 60_000);
});

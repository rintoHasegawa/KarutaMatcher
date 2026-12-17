'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

import { apiFetch } from '@/lib/api/client';

/** 1 行の最終変更（表示用） */
export type LastChange = { userName: string; createdAt: string };

type LatestResponse = {
  latest: Record<string, { userId: string | null; actorType: string; createdAt: string }>;
  users: Record<string, string>;
};

/** 同じ描画で要求された ID をまとめて 1 回で問い合わせるまでの待ち時間（ミリ秒） */
const BATCH_DELAY_MS = 30;

/** 取得結果を使い回す時間．編集画面から戻ったときに古い表示が残り続けないよう短くする */
const CACHE_TTL_MS = 60 * 1000;

type Entry = { promise: Promise<LastChange | null>; fetchedAt: number };

const cache = new Map<string, Entry>();
/** invalidateLastChanges のたびに進む版．表示中の行に取り直させるために使う */
let cacheVersion = 0;
const versionListeners = new Set<() => void>();

function subscribeVersion(listener: () => void) {
  versionListeners.add(listener);
  return () => {
    versionListeners.delete(listener);
  };
}

function getVersion() {
  return cacheVersion;
}

/**
 * 最終変更のキャッシュを捨て，表示中の行に取り直させる．
 * 他の人の保存を画面に反映するときに呼ぶ（キャッシュの有効期間内でも古い「最終変更」を出し続けないため）
 * @param table - 捨てるテーブル（players / matches）
 */
export function invalidateLastChanges(table: 'players' | 'matches'): void {
  for (const key of cache.keys()) {
    if (key.startsWith(`${table}:`)) cache.delete(key);
  }
  cacheVersion += 1;
  for (const listener of versionListeners) listener();
}
const pending = new Map<string, { ids: Set<string>; resolvers: Map<string, (v: LastChange | null) => void> }>();

function actorName(userId: string | null, actorType: string, users: Record<string, string>): string {
  if (userId) return users[userId] ?? '退会済みユーザー';
  return actorType === 'user' ? '退会済みユーザー' : 'システム';
}

function isLatestResponse(value: unknown): value is LatestResponse {
  if (!value || typeof value !== 'object') return false;
  const { latest, users } = value as Record<string, unknown>;
  return !!latest && typeof latest === 'object' && !!users && typeof users === 'object';
}

async function flush(table: string) {
  const batch = pending.get(table);
  pending.delete(table);
  if (!batch) return;
  const ids = [...batch.ids];
  let result: LatestResponse | null = null;
  try {
    const res = await apiFetch('/api/audit-logs/latest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table, ids }),
    });
    if (res.ok) {
      const body: unknown = await res.json();
      // 想定外の応答（形が違う JSON）で一覧の描画を巻き込んで例外にしない
      if (isLatestResponse(body)) result = body;
    }
  } catch (err) {
    console.error('Failed to fetch last changes:', err);
  }
  for (const id of ids) {
    const latest = result?.latest[id];
    batch.resolvers.get(id)?.(
      latest && result
        ? { userName: actorName(latest.userId, latest.actorType, result.users), createdAt: latest.createdAt }
        : null,
    );
    // 失敗した ID は次の表示で取り直せるようキャッシュから外す
    if (!result) cache.delete(`${table}:${id}`);
  }
}

/**
 * 1 行（選手・対戦）の最終変更を読み込む。
 * 一覧の各行から呼ばれるため，同じ時期に要求された ID をまとめて
 * POST /api/audit-logs/latest に 1 回で問い合わせる（行ごとの問い合わせにしない）。
 */
function loadLastChange(table: string, id: string): Promise<LastChange | null> {
  const key = `${table}:${id}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached.promise;

  let batch = pending.get(table);
  if (!batch) {
    batch = { ids: new Set(), resolvers: new Map() };
    pending.set(table, batch);
    setTimeout(() => void flush(table), BATCH_DELAY_MS);
  }
  const current = batch;
  const promise = new Promise<LastChange | null>((resolve) => {
    current.ids.add(id);
    current.resolvers.set(id, resolve);
  });
  cache.set(key, { promise, fetchedAt: Date.now() });
  return promise;
}

/** 選手・対戦 1 行の最終変更（だれが・いつ）．変更履歴が無ければ null */
export function useLastChange(table: 'players' | 'matches', id: string): LastChange | null {
  const [state, setState] = useState<{ id: string; value: LastChange | null }>({ id, value: null });
  const version = useSyncExternalStore(subscribeVersion, getVersion, getVersion);

  useEffect(() => {
    let active = true;
    void loadLastChange(table, id).then((value) => {
      if (active) setState({ id, value });
    });
    return () => {
      active = false;
    };
  }, [table, id, version]);

  return state.id === id ? state.value : null;
}

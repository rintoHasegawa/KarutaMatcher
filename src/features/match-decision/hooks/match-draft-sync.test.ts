// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  MATCH_DRAFT_DELAYED_NOTICE_MS,
  MATCH_DRAFT_MAX_CONFLICT_RETRIES,
  MATCH_DRAFT_MESSAGES,
  MATCH_DRAFT_RETRY_BASE_MS,
} from '@/constants/match-draft';
import { createMatchDraftServer, draftOf, draftPair, draftPlayer, jsonRes, pid } from '@/test-utils/match-draft';

import type { DraftAction } from '../utils/draft-actions';
import { draftAfterCommit, type DraftState } from '../utils/draft-state';

import { createMatchDraftSync } from './match-draft-sync';

const ORG_ID = 'org-1';
const TODAY = '2026-12-22';
const [P1, P2, P3, P4, P5, P6] = [1, 2, 3, 4, 5, 6].map(pid);
const PLAYERS = [1, 2, 3, 4, 5, 6].map((n) => draftPlayer(n));
const BASE = draftOf({ participantIds: [P1, P2, P3, P4], pairs: [draftPair(P1, P2), draftPair(P3, P4)] });

const join = (playerId: string): DraftAction => ({ type: 'setParticipant', playerId, on: true });
const lock = (p1: string, p2: string): DraftAction => ({ type: 'setPairLocked', pair: { p1, p2 }, locked: true });

let server: ReturnType<typeof createMatchDraftServer>;
const syncs: ReturnType<typeof createMatchDraftSync>[] = [];

/** 溜まっている通信を終わらせる（再試行のタイマーは進めない） */
const settle = () => vi.advanceTimersByTimeAsync(0);

function startSync() {
  const sync = createMatchDraftSync(ORG_ID);
  syncs.push(sync);
  sync.setToday(TODAY);
  sync.start();
  return sync;
}

async function setup(draft: DraftState | undefined = BASE) {
  server = createMatchDraftServer({ players: PLAYERS, draft, date: TODAY });
  const sync = startSync();
  await settle();
  return sync;
}

/** 応答を手元で返すまで止める */
function hold(queue: 'get' | 'put' | 'commit' | 'players') {
  let release = () => {};
  server.on[queue].push((respond) => {
    const res = respond();
    return new Promise((resolve) => (release = () => resolve(res)));
  });
  return async () => {
    release();
    await settle();
  };
}

const networkError = () => {
  throw new TypeError('Failed to fetch');
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(`${TODAY}T03:00:00Z`) });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => server.handle(url, init)),
  );
});

afterEach(() => {
  for (const sync of syncs.splice(0)) sync.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('操作の送信', () => {
  test('操作はすぐ表示に反映し，見ていた version・日付と一緒に，作ったときのかるた会へ送る', async () => {
    const sync = await setup();

    expect(sync.dispatch(join(P5))).toBe(true);
    expect(sync.getSnapshot()).toMatchObject({ hasPending: true, draft: { participantIds: [P1, P2, P3, P4, P5] } });
    await settle();

    expect(server.puts).toEqual([
      { expectedVersion: 1, date: TODAY, state: { ...BASE, participantIds: [P1, P2, P3, P4, P5] } },
    ]);
    expect(sync.getSnapshot().hasPending).toBe(false);
    for (const [, init] of vi.mocked(fetch).mock.calls) {
      expect(new Headers(init?.headers).get('x-org-id')).toBe(ORG_ID);
    }
  });

  test('送信中の操作は溜めて，次の 1 回にまとめて送る', async () => {
    const sync = await setup();
    const release = hold('put');

    sync.dispatch(join(P5));
    await settle();
    sync.dispatch(join(P6));
    sync.dispatch(lock(P1, P2));
    await settle();
    expect(server.puts).toHaveLength(1);

    await release();
    expect(server.puts).toHaveLength(2);
    expect(server.draft()).toMatchObject({
      participantIds: [P1, P2, P3, P4, P5, P6],
      pairs: [draftPair(P1, P2, { locked: true }), draftPair(P3, P4)],
    });
  });

  test('すでにその状態の操作は受け付けず，送らない', async () => {
    const sync = await setup();
    expect(sync.dispatch(join(P1))).toBe(false);
    await settle();
    expect(server.puts).toEqual([]);
  });

  test.each([
    ['選手', 'players', { players: null }],
    ['下書き', 'get', { rowDate: null }],
  ] as const)('%sを取得し終えるまで操作を受け付けず，書かない', async (_label, queue, expected) => {
    server = createMatchDraftServer({ players: PLAYERS, draft: BASE, date: TODAY });
    const release = hold(queue);
    const sync = startSync();
    await settle();

    expect(sync.getSnapshot()).toMatchObject({ draft: null, ...expected });
    expect(sync.dispatch(join(P5))).toBe(false);
    await release();

    expect(sync.dispatch(join(P5))).toBe(true);
    await settle();
    expect(server.puts).toHaveLength(1);
    expect(server.draft().pairs).toEqual(BASE.pairs);
  });

  test('選手一覧の取得に失敗したら理由を出し，書かずに取り直す', async () => {
    server = createMatchDraftServer({ players: PLAYERS, draft: BASE, date: TODAY });
    server.on.players.push(() => jsonRes({ error: 'x' }, 500));
    const sync = startSync();
    await settle();
    expect(sync.getSnapshot()).toMatchObject({ draft: null, loadError: MATCH_DRAFT_MESSAGES.playersLoadFailed });

    await vi.advanceTimersByTimeAsync(MATCH_DRAFT_RETRY_BASE_MS);
    expect(sync.getSnapshot()).toMatchObject({ draft: BASE, loadError: null });
    expect(server.puts).toEqual([]);
  });

  test('下書きに手元の一覧に無い選手がいれば一覧を取り直し，今登録された選手を消さない', async () => {
    const sync = await setup();
    server.players = [...PLAYERS, draftPlayer(7)];
    server.writeByOther({ ...BASE, participantIds: [...BASE.participantIds, pid(7)] });

    // 他の人の書き込みの通知より先に操作した（409 で最新が返る）
    sync.dispatch(join(P5));
    await settle();

    expect(server.draft().participantIds).toEqual([P1, P2, P3, P4, pid(7), P5]);
  });

  test('サーバーが拒否したら（400・403）操作を捨て，理由を出して表示を戻す', async () => {
    const sync = await setup();
    server.on.put.push(() => jsonRes({ error: '権限がありません' }, 403));

    sync.dispatch(join(P5));
    await settle();

    expect(sync.getSnapshot()).toMatchObject({ draft: BASE, hasPending: false, error: '権限がありません' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.puts).toHaveLength(1);
  });
});

describe('他の人の書き込みと重なったとき（409）', () => {
  test('最新に自分の操作を適用し直して送り，両方が残る', async () => {
    const sync = await setup();
    // 他の人が前のペアを外した．自分は後ろのペアを固定する
    server.writeByOther({ ...BASE, pairs: [draftPair(P3, P4)] });

    sync.dispatch(lock(P3, P4));
    await settle();

    expect(server.puts.map((p) => p.expectedVersion)).toEqual([1, 2]);
    expect(server.draft().pairs).toEqual([draftPair(P3, P4, { locked: true })]);
    expect(sync.getSnapshot()).toMatchObject({ draft: server.draft(), hasPending: false, error: null });
  });

  test('操作の対象が無くなっていたら，その操作だけを捨てて知らせ，ほかの操作は送る', async () => {
    const sync = await setup();
    server.writeByOther({ ...BASE, pairs: [draftPair(P3, P4)] });
    const release = hold('put');

    sync.dispatch(lock(P1, P2));
    sync.dispatch(join(P5));
    await settle();
    await release();

    expect(server.draft()).toEqual({ ...BASE, pairs: [draftPair(P3, P4)], participantIds: [P1, P2, P3, P4, P5] });
    expect(sync.getSnapshot()).toMatchObject({ hasPending: false, error: MATCH_DRAFT_MESSAGES.dropped });
  });

  test('重なり続けたら上限で打ち切り，操作を捨てて知らせる', async () => {
    const sync = await setup();
    const conflicts = MATCH_DRAFT_MAX_CONFLICT_RETRIES + 1;
    for (let i = 0; i < conflicts; i++) {
      server.on.put.push((respond) => {
        server.writeByOther({ ...BASE, attendanceChoiceId: pid(100 + i) });
        return respond();
      });
    }

    sync.dispatch(join(P5));
    await vi.advanceTimersByTimeAsync(10_000);

    expect(server.puts).toHaveLength(conflicts);
    expect(sync.getSnapshot()).toMatchObject({
      draft: server.draft(),
      hasPending: false,
      error: MATCH_DRAFT_MESSAGES.dropped,
    });
    expect(server.draft().participantIds).not.toContain(P5);
  });
});

describe('通信エラー', () => {
  test('操作を残したまま知らせ，間隔をあけて送り直す', async () => {
    const sync = await setup();
    server.on.put.push(networkError, () => jsonRes({}, 503));

    sync.dispatch(join(P5));
    await settle();
    expect(sync.getSnapshot()).toMatchObject({ hasPending: true, delayed: false });

    await vi.advanceTimersByTimeAsync(MATCH_DRAFT_DELAYED_NOTICE_MS);
    expect(server.puts).toHaveLength(2);
    expect(sync.getSnapshot()).toMatchObject({ hasPending: true, delayed: true });

    await vi.advanceTimersByTimeAsync(MATCH_DRAFT_RETRY_BASE_MS * 2);
    expect(server.puts).toHaveLength(3);
    expect(server.draft().participantIds).toContain(P5);
    expect(sync.getSnapshot()).toMatchObject({ hasPending: false, delayed: false });
  });

  test('書き込めたのに応答だけが消えたら，同じ操作をもう一度適用しない', async () => {
    const sync = await setup();
    server.on.put.push((respond) => {
      respond();
      return networkError();
    });
    sync.dispatch({ type: 'swapPlayers', a: P1, b: P3, partners: { a: P2, b: P4 } });
    await settle();
    expect(sync.getSnapshot().hasPending).toBe(true);

    await vi.advanceTimersByTimeAsync(MATCH_DRAFT_RETRY_BASE_MS);

    expect(server.row.version).toBe(2);
    expect(server.draft().pairs).toEqual([draftPair(P3, P2), draftPair(P1, P4)]);
    expect(sync.getSnapshot()).toMatchObject({ draft: server.draft(), hasPending: false, error: null });
  });

  test('画面を離れたら（stop）再試行しない', async () => {
    const sync = await setup();
    server.on.put.push(networkError);
    sync.dispatch(join(P5));
    await settle();

    sync.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(server.puts).toHaveLength(1);
  });
});

describe('サーバーの下書きの取り込み', () => {
  test('新しい version の通知で取り直し，手元の version 以下の通知（自分の書き込み）では取り直さない', async () => {
    const sync = await setup();
    const gets = server.gets;
    server.writeByOther({ ...BASE, participantIds: [P1, P2, P3, P4, P6] });

    sync.notifyVersion(1);
    await settle();
    expect(server.gets).toBe(gets);

    sync.notifyVersion(2);
    await settle();
    expect(server.gets).toBe(gets + 1);
    expect(sync.getSnapshot().draft).toEqual(server.draft());
  });

  test('先に出した取得の古い応答が後から届いても，新しい下書きを巻き戻さない', async () => {
    const sync = await setup();
    const releaseOld = hold('get');
    sync.resync();
    await settle();

    sync.dispatch(join(P5));
    await settle();
    expect(server.row.version).toBe(2);
    await releaseOld();

    expect(sync.getSnapshot().draft?.participantIds).toContain(P5);
  });

  test('送信中に届いた通知は，送り終えてから取り直す', async () => {
    const sync = await setup();
    const release = hold('put');
    sync.dispatch(join(P5));
    await settle();
    const gets = server.gets;
    server.writeByOther({ ...server.draft(), attendanceChoiceId: pid(101) });
    sync.notifyVersion(3);
    await settle();
    expect(server.gets).toBe(gets);

    await release();
    expect(sync.getSnapshot().draft).toEqual(server.draft());
    expect(sync.getSnapshot().draft).toMatchObject({ attendanceChoiceId: pid(101), participantIds: [P1, P2, P3, P4, P5] });
  });

  test('前の日の下書きは空として扱い，最初の操作で今日の下書きに置き換える', async () => {
    server = createMatchDraftServer({ players: PLAYERS });
    server.row = { version: 7, date: '2026-12-21', state: BASE, updatedAt: '2026-12-21T12:00:00Z' };
    const sync = startSync();
    await settle();
    expect(sync.getSnapshot().draft).toEqual(draftOf());

    sync.dispatch(join(P5));
    await settle();
    expect(server.puts).toEqual([{ expectedVersion: 7, date: TODAY, state: draftOf({ participantIds: [P5] }) }]);
  });

  test('前の日の下書きでも，最後の操作から 3 時間以内なら続きとして使う', async () => {
    server = createMatchDraftServer({ players: PLAYERS });
    server.row = { version: 7, date: '2026-12-21', state: BASE, updatedAt: `${TODAY}T00:00:01Z` };
    const sync = startSync();
    await settle();
    expect(sync.getSnapshot().draft).toEqual(BASE);
  });

  test('下書きの日付が先なら（この端末の時計が遅れている），そちらの日付で書く', async () => {
    const sync = await setup();
    server.writeByOther(BASE, '2026-12-23');
    sync.notifyVersion(2);
    await settle();

    sync.dispatch(join(P5));
    await settle();
    expect(server.puts.map((p) => p.date)).toEqual(['2026-12-23']);
  });

  test('壊れた下書きは空として扱い，上書きを許す', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sync = await setup({ broken: true } as unknown as DraftState);
    expect(sync.getSnapshot()).toMatchObject({ draft: draftOf(), unsupported: false });
    expect(consoleError).toHaveBeenCalled();

    expect(sync.dispatch(join(P5))).toBe(true);
    await settle();
    expect(server.draft()).toEqual(draftOf({ participantIds: [P5] }));
  });

  test('知らない新しい形式の下書きには書かず，送れていない操作も捨てて再読み込みを促す', async () => {
    const sync = await setup();
    server.writeByOther({ v: 2 } as unknown as DraftState);

    sync.dispatch(join(P5));
    await settle();

    expect(sync.getSnapshot()).toMatchObject({ unsupported: true, hasPending: false });
    expect(sync.dispatch(join(P5))).toBe(false);
    await settle();
    expect(server.draft()).toEqual({ v: 2 });
  });
});

describe('確定', () => {
  test('version と日付だけを送り，次の試合用に空いた下書きを取り込む', async () => {
    const sync = await setup();

    await expect(sync.commit(TODAY)).resolves.toEqual({ ok: true });

    expect(server.commits.map((c) => c.body)).toEqual([{ expectedVersion: 1, date: TODAY }]);
    expect(sync.getSnapshot().draft).toEqual(draftAfterCommit(BASE));
  });

  test('未送信の操作がある間・確定の最中は確定できない', async () => {
    const sync = await setup();
    const releasePut = hold('put');
    sync.dispatch(join(P5));
    await expect(sync.commit(TODAY)).resolves.toEqual({ ok: false, message: MATCH_DRAFT_MESSAGES.delayed });
    await settle();
    await releasePut();
    expect(server.commits).toEqual([]);

    const releaseCommit = hold('commit');
    const first = sync.commit(TODAY);
    await expect(sync.commit(TODAY)).resolves.toMatchObject({ ok: false });
    await settle();
    await releaseCommit();
    await expect(first).resolves.toEqual({ ok: true });
    expect(server.commits).toHaveLength(1);
  });

  test('確定の最中の操作は，確定した後の下書きに適用して送る', async () => {
    const sync = await setup();
    const release = hold('commit');
    const committing = sync.commit(TODAY);
    await settle();
    sync.dispatch(join(P5));

    await release();
    await expect(committing).resolves.toEqual({ ok: true });
    await settle();
    expect(server.draft()).toEqual({ ...draftAfterCommit(BASE), participantIds: [P1, P2, P3, P4, P5] });
  });

  test('他の人が先に変えていたら「変更された」と伝え，最新を表示する', async () => {
    const sync = await setup();
    server.writeByOther({ ...BASE, pairs: [draftPair(P1, P3), draftPair(P2, P4)] });

    await expect(sync.commit(TODAY)).resolves.toEqual({ ok: false, message: MATCH_DRAFT_MESSAGES.changedByOthers });
    expect(sync.getSnapshot().draft).toEqual(server.draft());
  });

  test.each([
    ['応答が消えた', () => networkError()],
    ['500 番台が返った', () => jsonRes({}, 504)],
  ])('保存はできて%sら，下書きを取り直して「すでに保存されている」と伝える', async (_label, reply) => {
    const sync = await setup();
    server.on.commit.push((respond) => {
      respond();
      return reply();
    });

    await expect(sync.commit(TODAY)).resolves.toEqual({ ok: false, message: MATCH_DRAFT_MESSAGES.alreadySaved });
    expect(sync.getSnapshot().draft).toEqual(draftAfterCommit(BASE));
  });

  test('保存できずに通信が切れたら，ペアを残し，保存済みとは伝えない', async () => {
    const sync = await setup();
    server.on.commit.push(() => networkError());

    await expect(sync.commit(TODAY)).resolves.toEqual({
      ok: false,
      message: MATCH_DRAFT_MESSAGES.saveConnectionFailed,
    });
    expect(sync.getSnapshot().draft).toEqual(BASE);
  });

  test('保存できたかを確かめる取り直しも失敗したら，やり直しで「すでに保存されている」と伝え，二重に保存しない', async () => {
    const sync = await setup();
    server.on.commit.push((respond) => {
      respond();
      return networkError();
    });
    server.on.get.push(() => networkError());

    await expect(sync.commit(TODAY)).resolves.toEqual({
      ok: false,
      message: MATCH_DRAFT_MESSAGES.saveConnectionFailed,
    });
    await expect(sync.commit(TODAY)).resolves.toEqual({ ok: false, message: MATCH_DRAFT_MESSAGES.alreadySaved });
    // 1 回分だけ進んでいる
    expect(server.row.version).toBe(2);
  });
});

/** 仕様: 保存の表示は，この端末で次の操作を始めるまで出す．他の人の変更では消さない */
describe('保存した直後の対戦（lastCommit）', () => {
  const named = (id: string, name: string) => expect.objectContaining({ id, name });
  const SAVED_PAIRING = {
    pairs: [
      expect.objectContaining({ player1: named(P1, '選手1'), player2: named(P2, '選手2') }),
      expect.objectContaining({ player1: named(P3, '選手3'), player2: named(P4, '選手4') }),
    ],
    teamGroups: [],
    restPlayer: null,
  };
  const SAVED = { date: TODAY, matchNo: 1, pairing: SAVED_PAIRING };
  const clear: DraftAction = { type: 'clearParticipants' };

  async function setupSaved() {
    const sync = await setup();
    await sync.commit(TODAY);
    expect(sync.getSnapshot().lastCommit).toEqual(SAVED);
    return sync;
  }

  test('保存する前は無く，保存できたら日付・試合番号・保存した組み合わせを持つ', async () => {
    const sync = await setup();
    expect(sync.getSnapshot().lastCommit).toBeNull();
    await sync.commit(TODAY);
    expect(sync.getSnapshot().lastCommit).toEqual(SAVED);
  });

  test.each([
    // 保存された内容を確かめられないので，組み合わせも持たない
    ['JSON でない', () => new Response('<html>', { status: 201 }), undefined],
    ['番号が無い', () => jsonRes({ ...server.row }, 201), SAVED_PAIRING],
  ])('保存の応答が読めなければ（%s）番号なしで持つ', async (_label, reply, pairing) => {
    const sync = await setup();
    server.on.commit.push((respond) => {
      respond();
      return reply();
    });
    await expect(sync.commit(TODAY)).resolves.toEqual({ ok: true });
    expect(sync.getSnapshot().lastCommit).toEqual({ date: TODAY, matchNo: null, pairing });
    expect(sync.getSnapshot().draft).toEqual(draftAfterCommit(BASE));
  });

  test('保存した組み合わせに，団体戦（左右のとおり）と休みも入れる', async () => {
    const group = { id: pid(100), team1Name: '東', team2Name: '西' };
    const sync = await setup(
      draftOf({
        participantIds: [P1, P2, P3, P4, P5],
        pairs: [draftPair(P2, P1, { teamGroupId: group.id }), draftPair(P3, P4)],
        teamGroups: [group],
        restPlayerId: P5,
      }),
    );
    await sync.commit(TODAY);

    const pairing = sync.getSnapshot().lastCommit?.pairing;
    expect(pairing).toMatchObject({
      pairs: [
        { player1: { id: P2 }, player2: { id: P1 }, teamGroupId: group.id },
        { player1: { id: P3 }, player2: { id: P4 } },
      ],
      teamGroups: [group],
      restPlayer: { id: P5, name: '選手5' },
    });
    expect(pairing?.pairs[1].teamGroupId).toBeUndefined();
  });

  test.each<[string, () => unknown]>([
    ['保存されたペアが違う', () => draftAfterCommit({ ...BASE, pairs: [draftPair(P1, P2)] })],
    ['参加者が違う（休みの選手が直前に削除された等）', () => ({ ...draftAfterCommit(BASE), participantIds: [P1, P2, P3] })],
    ['下書きとして読めない', () => null],
  ])('応答の次の下書きが手元から作ったものと違えば（%s），日付と番号だけを持つ', async (_label, nextState) => {
    const sync = await setup();
    server.on.commit.push((respond) => {
      respond();
      server.row = { ...server.row, state: nextState() };
      return jsonRes({ matchNo: 1, ...server.row }, 201);
    });

    await expect(sync.commit(TODAY)).resolves.toEqual({ ok: true });

    expect(sync.getSnapshot().lastCommit).toEqual({ date: TODAY, matchNo: 1 });
  });

  test('応答を待つ間に選手の削除・改名を取り込んでも，保存した時点の選手と名前を持つ', async () => {
    const sync = await setup();
    const release = hold('commit');
    const committing = sync.commit(TODAY);
    await settle();
    server.players = [draftPlayer(1, { name: '改名後' }), ...PLAYERS.slice(2)];
    sync.refreshPlayers();
    await settle();
    // 前提: 手元の選手一覧は新しくなっている
    expect(sync.getSnapshot().players?.map((p) => p.name)).toEqual(['改名後', '選手3', '選手4', '選手5', '選手6']);

    await release();
    await expect(committing).resolves.toEqual({ ok: true });

    expect(sync.getSnapshot().lastCommit).toEqual(SAVED);
  });

  test('他の人の変更を取り込んでも，選手一覧・日付が変わっても消えない', async () => {
    const sync = await setupSaved();
    server.writeByOther({ ...server.draft(), participantIds: [P1, P2] });
    sync.notifyVersion(server.row.version);
    await settle();
    expect(sync.getSnapshot().draft?.participantIds).toEqual([P1, P2]);
    sync.refreshPlayers();
    sync.resync();
    sync.setToday('2026-12-23');
    await settle();
    expect(sync.getSnapshot().lastCommit).toEqual(SAVED);
  });

  test.each<[string, DraftAction]>([
    ['下書きが変わる操作', join(P5)],
    ['すでにその状態の操作', join(P1)],
    ['対象が無くなった操作', lock(P1, P2)],
  ])('この端末の次の操作（%s）で消える', async (_label, action) => {
    const sync = await setupSaved();
    sync.dispatch(action);
    expect(sync.getSnapshot().lastCommit).toBeNull();
  });

  test('clearLastCommit で消え，下書きは変えない．何も無ければ知らせない', async () => {
    const sync = await setupSaved();
    const listener = vi.fn();
    sync.subscribe(listener);
    sync.clearLastCommit();
    expect(sync.getSnapshot()).toMatchObject({ lastCommit: null, hasPending: false });
    expect(listener).toHaveBeenCalledTimes(1);
    sync.clearLastCommit();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('次の保存に失敗したら，前の保存の表示は残さない', async () => {
    const sync = await setupSaved();
    server.writeByOther(BASE);
    sync.notifyVersion(server.row.version);
    await settle();
    expect(sync.getSnapshot().lastCommit).toEqual(SAVED);

    server.on.commit.push(() => jsonRes({ error: '失敗' }, 400));
    await expect(sync.commit(TODAY)).resolves.toEqual({ ok: false, message: '失敗' });
    expect(sync.getSnapshot().lastCommit).toBeNull();
  });

  test('消えるペアの数は，送れていない操作も含めた今の表示で数える．取得前は 0', async () => {
    server = createMatchDraftServer({ players: PLAYERS, draft: BASE, date: TODAY });
    const sync = startSync();
    expect(sync.countLostPairs(clear)).toBe(0);
    await settle();
    expect(sync.countLostPairs(clear)).toBe(2);
    const release = hold('put');
    sync.dispatch({ type: 'removePair', pair: { p1: P1, p2: P2 } });
    expect(sync.countLostPairs(clear)).toBe(1);
    await settle();
    await release();
  });
});

/**
 * 仕様: 自分の保存の後は履歴を取り直す．保存の応答が届かず保存されたか確かめられないとき，
 * 他の人が先に保存・変更していたとき（409）も同じ（Issue #339）
 */
describe('保存で対戦履歴が古くなった回数（historyRevision）', () => {
  const revision = (sync: ReturnType<typeof createMatchDraftSync>) => sync.getSnapshot().historyRevision;
  /** 保存はできたが，応答を差し替える */
  const savedBut = (reply: () => Response) =>
    server.on.commit.push((respond) => {
      respond();
      return reply();
    });
  const LOST: [string, () => Response][] = [
    ['応答が消えた', networkError],
    ['500 番台が返った', () => jsonRes({}, 504)],
  ];

  test('保存できるたびに増える．最初は 0', async () => {
    const sync = await setup();
    expect(revision(sync)).toBe(0);
    await sync.commit(TODAY);
    expect(revision(sync)).toBe(1);

    server.writeByOther(BASE);
    sync.notifyVersion(server.row.version);
    await settle();
    expect(revision(sync)).toBe(1);
    await sync.commit(TODAY);
    expect(revision(sync)).toBe(2);
  });

  test('保存の応答を読めなくても増える', async () => {
    const sync = await setup();
    savedBut(() => new Response('<html>', { status: 201 }));
    await sync.commit(TODAY);
    expect(revision(sync)).toBe(1);
  });

  test('他の人が先に変えていたら（409）増える', async () => {
    const sync = await setup();
    server.writeByOther({ ...BASE, pairs: [draftPair(P1, P3), draftPair(P2, P4)] });
    await expect(sync.commit(TODAY)).resolves.toMatchObject({ ok: false });
    expect(revision(sync)).toBe(1);
  });

  test.each(LOST)('保存はできて%sとき，下書きが進んでいるので増える', async (_label, reply) => {
    const sync = await setup();
    savedBut(reply);
    await expect(sync.commit(TODAY)).resolves.toMatchObject({ ok: false });
    expect(revision(sync)).toBe(1);
  });

  test('保存の応答が消えた後に他の人が次の試合を決め始めていても増える', async () => {
    const sync = await setup();
    savedBut(() => {
      server.writeByOther({ ...server.draft(), pairs: [draftPair(P1, P4)] });
      return networkError();
    });
    await expect(sync.commit(TODAY)).resolves.toMatchObject({ ok: false });
    expect(revision(sync)).toBe(1);
  });

  test.each(LOST)('%s後，下書きも取り直せなければ，保存されたか分からないので増える', async (_label, reply) => {
    const sync = await setup();
    server.on.commit.push(reply);
    server.on.get.push(networkError);
    await expect(sync.commit(TODAY)).resolves.toMatchObject({ ok: false });
    expect(revision(sync)).toBe(1);
  });

  test.each<[string, () => Response]>([
    ...LOST.map(([label, reply]): [string, () => Response] => [`${label}が，下書きは進んでいない`, reply]),
    ['409 以外の 400 番台で断られた', () => jsonRes({ error: 'x' }, 400)],
  ])('保存できていないと分かれば増えない（%s）', async (_label, reply) => {
    const sync = await setup();
    server.on.commit.push(reply);
    await expect(sync.commit(TODAY)).resolves.toMatchObject({ ok: false });
    expect(server.commits).toHaveLength(1);
    expect(revision(sync)).toBe(0);
  });

  test('送る前に断ったとき（ペアが無い・未送信の操作がある）は増えない', async () => {
    const sync = await setup({ ...BASE, pairs: [] });
    await expect(sync.commit(TODAY)).resolves.toEqual({ ok: false, message: MATCH_DRAFT_MESSAGES.noPairs });
    const release = hold('put');
    sync.dispatch(join(P5));
    await expect(sync.commit(TODAY)).resolves.toEqual({ ok: false, message: MATCH_DRAFT_MESSAGES.delayed });
    await settle();
    await release();
    expect(server.commits).toEqual([]);
    expect(revision(sync)).toBe(0);
  });

  test('保存の表示を消す操作（dispatch・clearLastCommit）では増えも戻りもしない', async () => {
    const sync = await setup();
    await sync.commit(TODAY);
    sync.clearLastCommit();
    expect(sync.getSnapshot()).toMatchObject({ lastCommit: null, historyRevision: 1 });
    sync.dispatch(join(P5));
    await settle();
    expect(revision(sync)).toBe(1);
  });
});

test('2 つの端末が別々のペアを操作すると，通知を通して両方の画面に両方が反映される', async () => {
  const a = await setup();
  const b = startSync();
  await settle();

  a.dispatch({ type: 'removePair', pair: { p1: P1, p2: P2 } });
  b.dispatch(lock(P3, P4));
  await settle();
  for (const sync of [a, b]) sync.notifyVersion(server.row.version);
  await settle();

  expect(server.draft().pairs).toEqual([draftPair(P3, P4, { locked: true })]);
  expect(a.getSnapshot().draft).toEqual(server.draft());
  expect(b.getSnapshot().draft).toEqual(server.draft());
});

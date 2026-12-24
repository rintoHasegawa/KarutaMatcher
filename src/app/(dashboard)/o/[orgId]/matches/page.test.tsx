import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { MATCH_NO_MESSAGES } from '@/constants/messages';
import { renderWithAuth } from '@/test-utils/auth';
import { createMatchDraftServer, draftOf, draftPair, draftPlayer, jsonRes, pid } from '@/test-utils/match-draft';
import { emitDraftChange } from '@/test-utils/realtime';
import { localToday } from '@/utils/local-date';

const replace = vi.fn();
const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
}));

vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

import MatchesLayout from './layout';
import MatchesPage from './page';

/**
 * 仕様: 参加者選びと対戦決めは 1 画面（/matches）で行う．
 * 履歴の取得は page.history.test.tsx，出欠の時間帯は page.attendance.test.tsx，日付の境界は page.tokyo.test.tsx
 */

const ORG_ID = 'test-org-id';
// 仕様（Issue #196）: 今日の日付はローカル時刻（利用者のブラウザ）の日付
const TODAY = localToday();
const TOO_FEW = '参加者を 2 人以上選んでください';
const SAVED = `対戦データを保存しました（${TODAY} 第3試合）`;

const PLAYERS = [
  draftPlayer(1, { name: 'あ選手', name_kana: 'アセンシュ' }),
  draftPlayer(2, { name: 'い選手', name_kana: 'イセンシュ' }),
  draftPlayer(3, { name: 'う選手', name_kana: 'ウセンシュ' }),
  draftPlayer(4, { name: 'え選手', name_kana: 'エセンシュ' }),
];

/** 次の試合番号は第 3 試合から始まり，保存するたびに進む */
function setupServer(options: Partial<Parameters<typeof createMatchDraftServer>[0]> = {}) {
  const server = createMatchDraftServer({ players: PLAYERS, ...options });
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const path = String(url);
    if (path.startsWith('/api/matches/next-match-no')) return jsonRes({ matchNo: 3 + server.commits.length });
    if (path.startsWith('/api/sort-settings')) return jsonRes({ sortOrder: ['name'] });
    return server.handle(url, init) ?? jsonRes([]);
  });
  return server;
}

/** 保存の応答の試合番号を第 3 試合にする */
function commitAsThird(server: ReturnType<typeof setupServer>) {
  server.on.commit.push(async (respond) => {
    const res = respond();
    return jsonRes({ ...(await res.json()), matchNo: 3 }, res.status);
  });
}

/** 下書きの Provider は layout にあるため，layout ごと描画する */
function renderPage(options?: Parameters<typeof renderWithAuth>[1]) {
  return renderWithAuth(
    <MatchesLayout>
      <MatchesPage />
    </MatchesLayout>,
    options,
  );
}

const searchBox = () => screen.getByRole('combobox', { name: '参加者を検索して追加' });
const findParticipantCount = (count: number) => screen.findByRole('heading', { name: `参加者（${count}名）` });
const decideButton = () => screen.getByRole('button', { name: '対戦を決める' });

/** 「確定・保存」→ 確認の「保存」 */
async function save(user: ReturnType<typeof userEvent.setup>) {
  const button = screen.getByRole('button', { name: '確定・保存' });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent(`${TODAY} 第3試合`);
  await user.click(within(dialog).getByRole('button', { name: '保存' }));
}

describe('MatchesPage（対戦を決める画面）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
    replace.mockClear();
    push.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  describe('開いたとき', () => {
    test('下書きを取得し終えるまでは読み込み中を表示し，取得できたら画面を出す', async () => {
      const server = setupServer();
      let release = () => {};
      server.on.get.push((respond) => new Promise((resolve) => (release = () => resolve(respond()))));

      renderPage();

      await waitFor(() => expect(server.gets).toBe(1));
      expect(screen.getByText('読み込み中...')).toBeInTheDocument();

      release();
      expect(await findParticipantCount(0)).toBeInTheDocument();
      expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument();
    });

    test('今日の日付と次の試合番号を表示する', async () => {
      setupServer();

      renderPage();

      expect(await screen.findByText('第3試合')).toBeInTheDocument();
      expect(screen.getByText(TODAY)).toBeInTheDocument();
    });

    test('選手が 0 人の会では，登録を促す案内だけを表示する', async () => {
      setupServer({ players: [] });

      renderPage();

      expect(
        await screen.findByText('選手が登録されていません。先に選手を登録してください。'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '対戦を決める' })).not.toBeInTheDocument();
    });

    // 仕様（SPEC_01「下書きの共有」）: 再読み込みや別の端末でも続きから決められる
    test('保存済みの下書きの参加者とペアを表示し，下書きを書き換えない', async () => {
      const server = setupServer({
        draft: draftOf({ participantIds: [1, 2, 3].map(pid), pairs: [draftPair(pid(1), pid(2))] }),
      });

      renderPage();

      expect(await findParticipantCount(3)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '対戦ペア（1組）' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '未対戦（1名）' })).toBeInTheDocument();
      expect(server.puts).toEqual([]);
    });

    test('下書きを取得できなければ理由を出し，参加者を選ばせない', async () => {
      const server = setupServer();
      server.on.get.push(() => jsonRes({ error: 'x' }, 500));

      renderPage();

      expect(await screen.findByRole('alert')).toHaveTextContent(MATCH_DRAFT_MESSAGES.loadFailed);
      expect(screen.queryByRole('combobox', { name: '参加者を検索して追加' })).not.toBeInTheDocument();
    });

    // 仕様（SPEC_02 権限）: viewer は対戦を決める画面に入れない（履歴へ移す）
    test('viewer では何も描画せず履歴へ移し，選手・下書き・対戦履歴・休み履歴・出欠を取得しない', async () => {
      setupServer();

      const { container } = renderPage({ session: { role: 'viewer' } });

      await waitFor(() => expect(replace).toHaveBeenCalledWith(`/o/${ORG_ID}/history`));
      expect(container).toBeEmptyDOMElement();
      const paths = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
      expect(
        paths.filter((path) => /^\/api\/(players|match-draft|match-rests|attendance-sheets)/.test(path) || path === '/api/matches'),
      ).toEqual([]);
    });
  });

  describe('参加者が足りないとき', () => {
    test.each([
      { label: '下書きがまだ無い', ids: undefined, count: 0 },
      { label: '参加者が 1 人だけ', ids: [pid(1)], count: 1 },
      { label: '2 人のうち 1 人が選手から削除された', ids: [pid(1), pid(9)], count: 1 },
    ])('$label場合も画面を開き，案内を出して「対戦を決める」を押せなくする', async ({ ids, count }) => {
      setupServer({ draft: ids && draftOf({ participantIds: ids }) });

      renderPage();

      expect(await findParticipantCount(count)).toBeInTheDocument();
      expect(screen.getByText(TOO_FEW)).toBeInTheDocument();
      expect(decideButton()).toBeDisabled();
      expect(replace).not.toHaveBeenCalled();
    });

    test('開いた後に他の人が参加者を 1 人に減らしたら，別の画面へ移らず案内を出す', async () => {
      const server = setupServer({ draft: draftOf({ participantIds: [pid(1), pid(2)] }) });
      renderPage();
      await findParticipantCount(2);
      expect(screen.queryByText(TOO_FEW)).not.toBeInTheDocument();

      server.writeByOther(draftOf({ participantIds: [pid(1)] }));
      emitDraftChange(server.row.version);

      expect(await screen.findByText(TOO_FEW)).toBeInTheDocument();
      expect(decideButton()).toBeDisabled();
      expect(replace).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
    });
  });

  describe('参加者を選んで決め，保存するまで', () => {
    test('検索と一覧で参加者を足し，対戦を決めて保存すると，保存の表示を出して次の試合に進む', async () => {
      const user = userEvent.setup();
      const server = setupServer();
      commitAsThird(server);
      renderPage();
      await findParticipantCount(0);

      // 検索で 1 人追加
      await user.type(searchBox(), 'あ選手{Enter}');
      expect(await findParticipantCount(1)).toBeInTheDocument();
      expect(decideButton()).toBeDisabled();

      // 一覧でもう 1 人追加
      await user.click(screen.getByRole('button', { name: '一覧から選ぶ' }));
      const list = screen.getByRole('dialog', { name: '参加者を一覧から選ぶ' });
      await user.click(within(list).getByRole('button', { name: /い選手/ }));
      await user.click(within(list).getByRole('button', { name: '閉じる' }));
      expect(await findParticipantCount(2)).toBeInTheDocument();
      expect(screen.queryByText(TOO_FEW)).not.toBeInTheDocument();
      await waitFor(() => expect(server.draft().participantIds).toEqual([pid(1), pid(2)]));

      await user.click(decideButton());
      expect(await screen.findByRole('heading', { name: '対戦ペア（1組）' })).toBeInTheDocument();
      await save(user);

      expect(await screen.findByText(SAVED)).toBeInTheDocument();
      expect(server.commits).toHaveLength(1);
      expect(server.commits[0].body.date).toBe(TODAY);
      expect(server.commits[0].draft.pairs).toHaveLength(1);
      // 次の試合のために，番号が進み，参加者は残り，ペアは空になる
      expect(await screen.findByText('第4試合')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '参加者（2名）' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /^対戦ペア/ })).not.toBeInTheDocument();
      expect(push).not.toHaveBeenCalled();
    });

    test('ペアの選手を参加から外すと，相手は未対戦に戻る（確認は出さない）', async () => {
      const user = userEvent.setup();
      const server = setupServer({
        draft: draftOf({ participantIds: [pid(1), pid(2)], pairs: [draftPair(pid(1), pid(2))] }),
      });
      renderPage();
      await findParticipantCount(2);

      await user.pointer({ target: screen.getByText('あ選手'), keys: '[MouseRight]' });
      await user.click(screen.getByRole('button', { name: '参加から外す' }));

      expect(await findParticipantCount(1)).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'い選手を参加から外す' })).toBeInTheDocument();
      await waitFor(() => expect(server.draft()).toMatchObject({ participantIds: [pid(2)], pairs: [] }));
    });
  });

  describe('保存の表示', () => {
    async function renderSaved(user: ReturnType<typeof userEvent.setup>) {
      const server = setupServer({
        draft: draftOf({ participantIds: [pid(1), pid(2)], pairs: [draftPair(pid(1), pid(2))] }),
      });
      commitAsThird(server);
      renderPage();
      await findParticipantCount(2);
      await save(user);
      await screen.findByText(SAVED);
      return server;
    }

    test('他の人が下書きを変えても消えず，自分が次の操作をすると消える', async () => {
      const user = userEvent.setup();
      const server = await renderSaved(user);

      server.writeByOther(draftOf({ participantIds: [1, 2, 3].map(pid) }));
      emitDraftChange(server.row.version);
      expect(await findParticipantCount(3)).toBeInTheDocument();
      expect(screen.getByText(SAVED)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'う選手を参加から外す' }));

      expect(screen.queryByText(SAVED)).not.toBeInTheDocument();
    });

    test('続けて次の対戦を決めると消える', async () => {
      const user = userEvent.setup();
      await renderSaved(user);

      await user.click(decideButton());

      expect(await screen.findByRole('heading', { name: '対戦ペア（1組）' })).toBeInTheDocument();
      expect(screen.queryByText(SAVED)).not.toBeInTheDocument();
    });

    test('保存に失敗したら出さず，理由を表示してペアを残す', async () => {
      const user = userEvent.setup();
      const server = setupServer({
        draft: draftOf({ participantIds: [pid(1), pid(2)], pairs: [draftPair(pid(1), pid(2))] }),
      });
      server.on.commit.push(() => jsonRes({ error: '保存できない理由' }, 400));
      renderPage();
      await findParticipantCount(2);

      await save(user);

      expect(await screen.findByText('保存できない理由')).toBeInTheDocument();
      expect(screen.queryByText(/対戦データを保存しました/)).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '対戦ペア（1組）' })).toBeInTheDocument();
    });
  });

  /** リアルタイムの通知は 1 度も流さない（接続が切れている間に他の人が保存した状態．Issue #360） */
  describe('試合番号の取り直し（通知なし）', () => {
    /** 参加者が 2 人いて，第 3 試合と表示している画面を開く */
    async function renderThird(pairs = [draftPair(pid(1), pid(2))]) {
      const server = setupServer({ draft: draftOf({ participantIds: [pid(1), pid(2)], pairs }) });
      renderPage();
      await screen.findByText('第3試合');
      return server;
    }

    /** これ以降の試合番号の取得を，応答するか時間切れになるまで止める */
    function holdMatchNo() {
      const original = vi.mocked(fetch).getMockImplementation()!;
      const waiting: ((res: Response) => void)[] = [];
      vi.mocked(fetch).mockImplementation((url, init) => {
        if (!String(url).startsWith('/api/matches/next-match-no')) return original(url, init);
        return new Promise((resolve, reject) => {
          waiting.push(resolve);
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        });
      });
      return {
        count: () => waiting.length,
        respond: (matchNo: number) => act(async () => waiting.forEach((resolve) => resolve(jsonRes({ matchNo })))),
      };
    }

    async function openConfirm(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: '確定・保存' }));
      const dialog = screen.getByRole('dialog');
      return { dialog, confirm: within(dialog).getByRole('button', { name: '保存' }) };
    }

    test('保存の確認を開くと取り直し，終わるまで番号を出さず「保存」を押せない．届いたら新しい番号で押せる', async () => {
      const user = userEvent.setup();
      await renderThird();
      const matchNo = holdMatchNo();

      const { dialog, confirm } = await openConfirm(user);
      expect(dialog).toHaveTextContent('試合番号を取得中…');
      expect(dialog).not.toHaveTextContent('第3試合');
      expect(confirm).toBeDisabled();

      await matchNo.respond(4);
      expect(dialog).toHaveTextContent(`${TODAY} 第4試合`);
      expect(confirm).toBeEnabled();
    });

    test('確認を開いて 5 秒応答が無ければ，取得できなかったと案内して保存できる', async () => {
      const user = userEvent.setup();
      const server = await renderThird();
      holdMatchNo();
      const timeouts: { ms: number; controller: AbortController }[] = [];
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        const controller = new AbortController();
        timeouts.push({ ms, controller });
        return controller.signal;
      });

      const { dialog, confirm } = await openConfirm(user);
      expect(confirm).toBeDisabled();
      expect(timeouts.map(({ ms }) => ms)).toEqual([5_000]);
      await act(async () => timeouts[0].controller.abort(new DOMException('timeout', 'TimeoutError')));

      expect(dialog).toHaveTextContent(MATCH_NO_MESSAGES.fetchFailedAssignOnSave);
      await user.click(confirm);
      await waitFor(() => expect(server.commits).toHaveLength(1));
    });

    test('「対戦を決める」を押すと取り直し，終わるまで前の番号を出したままにする', async () => {
      const user = userEvent.setup();
      await renderThird([]);
      const matchNo = holdMatchNo();

      await user.click(decideButton());
      await waitFor(() => expect(matchNo.count()).toBe(1));
      expect(screen.getByText('第3試合')).toBeInTheDocument();

      await matchNo.respond(4);
      expect(screen.getByText('第4試合')).toBeInTheDocument();
      expect(screen.queryByText('第3試合')).not.toBeInTheDocument();
    });
  });

  describe('一覧の「全解除」', () => {
    test('ペアが消えるときは組数を示して確認し，キャンセルなら何も変えず，続ければ全員外す', async () => {
      const user = userEvent.setup();
      const server = setupServer({
        draft: draftOf({
          participantIds: [1, 2, 3, 4].map(pid),
          pairs: [draftPair(pid(1), pid(2)), draftPair(pid(3), pid(4))],
        }),
      });
      renderPage();
      await findParticipantCount(4);
      await user.click(screen.getByRole('button', { name: '一覧から選ぶ' }));
      const list = screen.getByRole('dialog', { name: '参加者を一覧から選ぶ' });
      const openConfirm = async () => {
        await user.click(within(list).getByRole('button', { name: '全解除' }));
        return screen.getByText(/決めかけの対戦ペアが/).closest('dialog') as HTMLElement;
      };

      const confirm = await openConfirm();
      expect(confirm).toHaveTextContent('2 組');
      await user.click(within(confirm).getByRole('button', { name: 'キャンセル' }));

      expect(confirm).not.toHaveAttribute('open');
      // 確認を閉じても一覧は開いたまま
      expect(list).toHaveAttribute('open');
      expect(screen.getByRole('heading', { name: '参加者（4名）' })).toBeInTheDocument();
      expect(server.puts).toEqual([]);

      await user.click(within(await openConfirm()).getByRole('button', { name: '変更する' }));

      expect(await findParticipantCount(0)).toBeInTheDocument();
      await waitFor(() => expect(server.draft()).toMatchObject({ participantIds: [], pairs: [] }));
    });
  });
});

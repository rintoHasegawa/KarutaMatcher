import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { emitDbChange, resetFormShareMock, sentFormShares } from '@/test-utils/realtime';

import { useTeamMatchEdit } from './use-team-match-edit';
import type { MatchEditData } from '../utils/types';

/** 仕様（Issue #258）: 団体戦の欄は入力途中を共有せず，変更の保存時の衝突だけを検知する（解除・左右の入れ替えには無い） */

vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) => (globalThis.fetch as typeof fetch)(...args),
}));

const DATE = '2026-04-01';
const TEAM = { id: 't1', date: DATE, team1_name: '東京', team2_name: '大阪', created_at: '' };
const INPUT = { team1Name: '京都', team2Name: '大阪', matchIds: ['m1', 'm3'] };

const match = (id: string, team_match_id: string | null) =>
  ({ id, team_match_id }) as MatchEditData;
const MATCHES = [match('m1', 't1'), match('m2', 't1'), match('m3', null)];

function res(data: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => data } as Response;
}

let teams: (typeof TEAM)[];
let write: () => Promise<Response>;

function writes() {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method)
    .map(([url, init]) => [
      init!.method,
      url,
      init!.body ? JSON.parse(init!.body as string) : undefined,
    ]);
}

async function open() {
  const reloadMatches = vi.fn<(silent?: boolean) => Promise<void>>(async () => {});
  const view = renderHook(
    ({ matches }) => useTeamMatchEdit({ date: DATE, matchNo: '1', matches, reloadMatches }),
    { initialProps: { matches: MATCHES } },
  );
  await waitFor(() => expect(view.result.current.teamMatches).toEqual(teams));
  return { ...view, reloadMatches };
}

beforeEach(() => {
  resetFormShareMock();
  teams = [TEAM];
  write = async () => res({ success: true });
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, init?: RequestInit) =>
      init?.method ? write() : Promise.resolve(res(teams)),
    ),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useTeamMatchEdit', () => {
  test('変更は，画面で見ていたチーム名とペアを expected として送る', async () => {
    const { result, reloadMatches } = await open();
    await act(async () => expect(await result.current.updateTeamMatch('t1', INPUT)).toBe(true));
    expect(writes()).toEqual([
      [
        'PUT',
        '/api/team-matches/t1',
        { ...INPUT, expected: { team1Name: '東京', team2Name: '大阪', matchIds: ['m1', 'm2'] } },
      ],
    ]);
    expect(reloadMatches).toHaveBeenCalledTimes(1);
    expect(sentFormShares()).toEqual([]);
  });

  test('409 なら理由を出して最新を読み直し，もう一度送ると読み直した内容を expected にする', async () => {
    const { result, rerender, reloadMatches } = await open();
    write = async () => {
      teams = [{ ...TEAM, team1_name: '奈良' }];
      return res({ error: TEAM_MATCH_MESSAGES.changedByOthers }, 409);
    };
    await act(async () => expect(await result.current.updateTeamMatch('t1', INPUT)).toBe(false));
    expect(result.current.error).toBe(TEAM_MATCH_MESSAGES.changedByOthers);
    expect(result.current.busy).toBe(false);
    expect(result.current.teamMatches[0].team1_name).toBe('奈良');
    expect(reloadMatches).toHaveBeenCalledTimes(1);

    rerender({ matches: [match('m1', 't1'), match('m2', null), match('m3', null)] });
    write = async () => res({ success: true });
    await act(async () => expect(await result.current.updateTeamMatch('t1', INPUT)).toBe(true));
    expect(writes()[1][2].expected).toEqual({
      team1Name: '奈良',
      team2Name: '大阪',
      matchIds: ['m1'],
    });
    expect(result.current.error).toBeNull();
  });

  // 仕様: 400・404・409 は画面の内容が古いせいかもしれないので取り直す．確認済みとして扱うのは 409 だけ
  test.each<[string, number, string, (typeof TEAM)[]]>([
    [
      '含めていたペアが削除された',
      409,
      TEAM_MATCH_MESSAGES.changedByOthers,
      [{ ...TEAM, team1_name: '奈良' }],
    ],
    [
      '足すつもりのペアが削除された',
      400,
      TEAM_MATCH_MESSAGES.invalidPairs,
      [{ ...TEAM, team1_name: '奈良' }],
    ],
    ['団体戦が解除された', 404, TEAM_MATCH_MESSAGES.notFound, []],
  ])(
    '%s（%i）なら，知らせが届いていなくても，表示を残したまま今の内容を取り直す',
    async (_label, status, message, next) => {
      const { result, reloadMatches } = await open();
      write = async () => {
        teams = next;
        return res({ error: message }, status);
      };
      await act(async () => expect(await result.current.updateTeamMatch('t1', INPUT)).toBe(false));

      expect(result.current.error).toBe(message);
      expect(result.current.teamMatches).toEqual(next);
      // 読み込み中の表示に切り替えると，入力途中のフォームが消える
      expect(reloadMatches.mock.calls).toEqual([[true]]);
      expect(result.current.updateConflict).toEqual(status === 409 ? { teamId: 't1' } : null);
      expect(result.current.busy).toBe(false);
    },
  );

  test('画面が古いせいではない失敗（500）では読み直さず，エラーを出す', async () => {
    const { result, reloadMatches } = await open();
    write = async () => res({ error: '更新できません' }, 500);
    await act(async () => expect(await result.current.updateTeamMatch('t1', INPUT)).toBe(false));
    expect(result.current.error).toBe('更新できません');
    expect(reloadMatches).not.toHaveBeenCalled();
  });

  test('解除と左右の入れ替えには expected を付けない', async () => {
    const { result } = await open();
    await act(async () => void (await result.current.dissolveTeamMatch('t1')));
    await act(async () => void (await result.current.swapSides(MATCHES[0])));
    expect(writes()).toEqual([
      ['DELETE', '/api/team-matches/t1', undefined],
      ['PUT', '/api/matches/m1', { swap_sides: true }],
    ]);
  });

  test('続けて呼んでも送るのは 1 回だけ', async () => {
    const { result } = await open();
    await act(async () => {
      const first = result.current.updateTeamMatch('t1', INPUT);
      expect(await result.current.updateTeamMatch('t1', INPUT)).toBe(false);
      expect(await first).toBe(true);
    });
    expect(writes()).toHaveLength(1);
  });

  test('ほかの人が団体戦を変えたら取り直し，取り直しに失敗しても今の表示を残してエラーを出さない', async () => {
    const { result } = await open();
    teams = [{ ...TEAM, team1_name: '奈良' }];
    emitDbChange('team_matches');
    await waitFor(() => expect(result.current.teamMatches[0].team1_name).toBe('奈良'));

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValue(res({ error: 'x' }, 500));
    emitDbChange('team_matches');
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(result.current.teamMatches[0].team1_name).toBe('奈良');
    expect(result.current.error).toBeNull();
  });

  // 仕様（Issue #391）: 取得の失敗や古い応答を「解除された」と扱わない．保存・解除の 404 は，もう無いものとして一覧から除く
  describe('団体戦が無くなった', () => {
    const OTHER = { ...TEAM, id: 't2', team1_name: '京都' };
    const gone = async () => res({ error: TEAM_MATCH_MESSAGES.notFound }, 404);
    /** 以後の GET を，呼ばれた順に好きなときに応答できるようにする */
    function holdReads() {
      const reads: ((response: Response) => void)[] = [];
      vi.mocked(fetch).mockImplementation(
        () => new Promise<Response>((resolve) => reads.push(resolve)),
      );
      return reads;
    }
    const requestRead = async (reads: unknown[], count: number) => {
      emitDbChange('team_matches');
      await waitFor(() => expect(reads).toHaveLength(count));
    };

    test.each<[string, () => Promise<Response>]>([
      ['通信エラー', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['配列でない応答', async () => res({ success: true })],
    ])('取り直しの失敗（%s）では，今の一覧を残してエラーを出さない', async (_label, failed) => {
      const { result } = await open();
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(fetch).mockImplementation(failed);
      emitDbChange('team_matches');
      await waitFor(() => expect(spy).toHaveBeenCalled());
      expect(result.current.teamMatches).toEqual([TEAM]);
      expect(result.current.error).toBeNull();
    });

    test('最初の取得が配列でない応答なら，取得の失敗として知らせ，clearError で消せる', async () => {
      vi.mocked(fetch).mockImplementation(async () => res({ success: true }));
      const { result } = renderHook(() =>
        useTeamMatchEdit({ date: DATE, matchNo: '1', matches: MATCHES, reloadMatches: async () => {} }),
      );
      await waitFor(() => expect(result.current.error).toBe(TEAM_MATCH_MESSAGES.fetchFailed));
      expect(result.current.teamMatches).toEqual([]);
      act(() => result.current.clearError());
      expect(result.current.error).toBeNull();
    });

    test('新しい一覧の後に届いた古い一覧は捨てる', async () => {
      const { result } = await open();
      const reads = holdReads();
      await requestRead(reads, 1);
      await requestRead(reads, 2);
      await act(async () => reads[1](res([TEAM, OTHER])));
      expect(result.current.teamMatches).toEqual([TEAM, OTHER]);
      await act(async () => reads[0](res([])));
      expect(result.current.teamMatches).toEqual([TEAM, OTHER]);
    });

    test('順番どおりに届いた一覧は，どちらも反映する', async () => {
      const { result } = await open();
      const reads = holdReads();
      await requestRead(reads, 1);
      await requestRead(reads, 2);
      await act(async () => reads[0](res([TEAM, OTHER])));
      expect(result.current.teamMatches).toEqual([TEAM, OTHER]);
      await act(async () => reads[1](res([OTHER])));
      expect(result.current.teamMatches).toEqual([OTHER]);
    });

    test.each<['updateTeamMatch' | 'dissolveTeamMatch', boolean, string | null]>([
      ['updateTeamMatch', false, TEAM_MATCH_MESSAGES.notFound],
      ['dissolveTeamMatch', true, null],
    ])(
      '%s が 404 なら，取り直しに失敗してもその団体戦だけを一覧から除く（戻り値 %s）',
      async (operation, ok, error) => {
        teams = [TEAM, OTHER];
        const { result } = await open();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(fetch).mockImplementation(async (_url, init) =>
          init?.method ? gone() : res({ error: 'x' }, 500),
        );
        await act(async () => expect(await result.current[operation]('t1', INPUT)).toBe(ok));
        expect(result.current.teamMatches).toEqual([OTHER]);
        expect(result.current.error).toBe(error);
        expect(result.current.busy).toBe(false);
      },
    );

    test('解除を送っている間から自分の解除として覚え，失敗したら取り消す', async () => {
      const { result } = await open();
      expect(result.current.ownDissolvedTeamIds).toEqual([]);
      const { promise, resolve: respond } = Promise.withResolvers<Response>();
      write = () => promise;
      let done: Promise<boolean> | undefined;
      act(() => void (done = result.current.dissolveTeamMatch('t1')));
      expect(result.current.ownDissolvedTeamIds).toEqual(['t1']);

      await act(async () => {
        respond(res({ error: '解除できません' }, 500));
        expect(await done).toBe(false);
      });
      expect(result.current.ownDissolvedTeamIds).toEqual([]);
      expect(result.current.teamMatches).toEqual([TEAM]);
      expect(result.current.error).toBe('解除できません');
    });
  });
});

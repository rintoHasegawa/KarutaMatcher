import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { renderWithAuth } from '@/test-utils/auth';
import { createMatchDraftServer, draftOf, draftPlayer, pid } from '@/test-utils/match-draft';
import { emitDbChange, emitDraftChange, realtimeContextMock } from '@/test-utils/realtime';

import { MatchDraftNotice } from '../components/MatchDraftNotice';
import { MatchDraftProvider, useMatchDraft } from '../contexts/match-draft-context';

vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

// 仕様（SPEC_01「下書きの共有」）: 通知・再接続・画面に戻ったとき・オンラインに戻ったときに取り直す
let server: ReturnType<typeof createMatchDraftServer>;

function Participants() {
  const { state } = useMatchDraft();
  const names = state?.allPlayers.filter((p) => state.selectedIds.has(p.id)).map((p) => p.name);
  return <p data-testid="names">{names ? names.join(',') : '取得前'}</p>;
}

function renderDraft(session?: Parameters<typeof renderWithAuth>[1]) {
  return renderWithAuth(
    <MatchDraftProvider>
      <MatchDraftNotice />
      <Participants />
    </MatchDraftProvider>,
    session,
  );
}

const names = () => screen.getByTestId('names').textContent;

beforeEach(() => {
  server = createMatchDraftServer({
    players: [draftPlayer(1), draftPlayer(2)],
    draft: draftOf({ participantIds: [pid(1)] }),
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => server.handle(url, init)),
  );
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('MatchDraftProvider', () => {
  test.each([
    ['他の端末の書き込みの通知', () => emitDraftChange(server.row.version)],
    ['Realtime の再接続', () => emitDraftChange(null)],
    ['画面に戻ったとき', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['オンラインに戻ったとき', () => window.dispatchEvent(new Event('online'))],
  ])('%sに下書きを取り直して表示する', async (_label, trigger) => {
    renderDraft();
    await waitFor(() => expect(names()).toBe('選手1'));

    server.writeByOther(draftOf({ participantIds: [pid(1), pid(2)] }));
    act(() => trigger());

    await waitFor(() => expect(names()).toBe('選手1,選手2'));
  });

  test('選手が削除された通知で選手一覧を取り直し，参加者から外して表示する', async () => {
    renderDraft();
    await waitFor(() => expect(names()).toBe('選手1'));

    server.players = [draftPlayer(2)];
    emitDbChange('players');

    await waitFor(() => expect(names()).toBe(''));
    expect(server.puts).toEqual([]);
  });

  test('アンマウント後は通知が来ても取り直さない', async () => {
    const { unmount } = renderDraft();
    await waitFor(() => expect(names()).toBe('選手1'));
    const { gets } = server;
    unmount();

    emitDraftChange(99);
    window.dispatchEvent(new Event('online'));
    await Promise.resolve();
    expect(server.gets).toBe(gets);
  });

  test('viewer では何も取得しない', async () => {
    renderDraft({ session: { role: 'viewer' } });
    emitDraftChange(5);
    emitDraftChange(null);
    await Promise.resolve();
    expect(fetch).not.toHaveBeenCalled();
    expect(names()).toBe('取得前');
  });

  test('以前の版が sessionStorage に残した途中の状態と探索時間を消し，無関係なキーは残す', async () => {
    for (const key of ['matchDecisionState', 'selectedParticipantIds', 'selectedAttendanceChoiceId', 'matchSearchTimeLimit']) {
      sessionStorage.setItem(key, 'x');
    }
    sessionStorage.setItem('unrelatedKey', 'x');
    renderDraft();
    await waitFor(() => expect(names()).toBe('選手1'));
    expect(Object.keys(sessionStorage)).toEqual(['unrelatedKey']);
  });
});

describe('MatchDraftNotice', () => {
  test('何も無ければ帯を出さず，Realtime が切れていれば知らせる', async () => {
    const { unmount } = renderDraft();
    await waitFor(() => expect(names()).toBe('選手1'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    unmount();

    const connected = realtimeContextMock.useRealtime();
    vi.spyOn(realtimeContextMock, 'useRealtime').mockReturnValue({ ...connected, status: 'disconnected' } as never);
    renderDraft();
    expect(await screen.findByRole('status')).toHaveTextContent(MATCH_DRAFT_MESSAGES.disconnected);
  });

  test('知らない新しい形式の下書きなら再読み込みを案内する', async () => {
    server.row = { ...server.row, state: { v: 2 } };
    renderDraft();
    expect(await screen.findByRole('alert')).toHaveTextContent(MATCH_DRAFT_MESSAGES.unsupported);
  });
});

/**
 * 対戦決定の下書き（/api/match-draft）を使う画面・フックのテスト用ヘルパー．
 *
 * createMatchDraftServer は下書きの API をメモリ上でまねる（version が違えば 409・確定で下書きを空ける）．
 * 使い方:
 *   const server = createMatchDraftServer({ players: [...], draft: draftOf({ participantIds: [...] }) });
 *   fetch のモックの中で server.handle(url, init) を先に呼び，null なら他の API として扱う
 *   server.on.put.push(async (respond) => ...); // 次の 1 回だけ応答を差し替える（遅延・失敗・応答の消失）
 */
import type { ReactNode } from 'react';

import { MATCH_DRAFT_API_PATH, MATCH_DRAFT_COMMIT_API_PATH } from '@/constants/match-draft';
import { AuthProvider, type AuthSession } from '@/contexts/auth-context';
import { OrgProvider } from '@/contexts/org-context';
import { MatchDraftProvider } from '@/features/match-decision/contexts/match-draft-context';
import {
  draftAfterCommit,
  emptyDraft,
  parseDraft,
  type DraftPair,
  type DraftState,
} from '@/features/match-decision/utils/draft-state';
import type { PlayerWithGrade } from '@/features/match-decision/utils/types';
import { localToday } from '@/utils/local-date';

import { createPlayer } from './fixtures/player';

/** テスト用の選手 ID（下書きは UUID しか受け付けない） */
export function pid(n: number): string {
  return `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/** /api/players が返す選手 */
export function draftPlayer(n: number, overrides: Partial<PlayerWithGrade> = {}): PlayerWithGrade {
  return { ...createPlayer({ id: pid(n), name: `選手${n}` }), grade_options: null, ...overrides };
}

/** 一部だけ指定した下書き */
export function draftOf(overrides: Partial<DraftState> = {}): DraftState {
  return { ...emptyDraft(), ...overrides };
}

/** 下書きのペア */
export function draftPair(p1: string, p2: string, overrides: Partial<DraftPair> = {}): DraftPair {
  return { p1, p2, note: '', locked: false, ...overrides };
}

type Row = { version: number; date: string | null; state: unknown; updatedAt: string | null };
type SaveBody = { expectedVersion: number; date: string; state: DraftState };
type CommitBody = { expectedVersion: number; date: string };

/** 応答の差し替え．respond を呼ぶとサーバーが普通に処理する（呼んだ後に失敗させれば「応答だけ消えた」になる） */
type Responder = (respond: () => Response) => Response | Promise<Response>;

/** メモリ上の下書きのサーバー（row・players は書き換えてよい） */
type MatchDraftServer = {
  players: PlayerWithGrade[];
  row: Row;
  /** 届いた書き込みのボディ */
  puts: SaveBody[];
  /** 届いた確定のボディと，そのときの下書き */
  commits: { body: CommitBody; draft: DraftState }[];
  /** 下書きの取得の回数 */
  gets: number;
  on: Record<'get' | 'put' | 'commit' | 'players', Responder[]>;
  /** 今の下書き */
  draft: () => DraftState;
  /** 他の人が下書きを書き換えた */
  writeByOther: (next: DraftState, rowDate?: string) => void;
  /** 下書き・選手一覧の API ならその応答，ほかの API なら null */
  handle: (url: unknown, init?: RequestInit) => Promise<Response> | null;
};

/** JSON の応答 */
export function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** 下書きの API と選手一覧の API をメモリ上でまねる */
export function createMatchDraftServer({
  players,
  draft,
  date = localToday(),
}: {
  players: PlayerWithGrade[];
  draft?: DraftState;
  date?: string;
}): MatchDraftServer {
  const now = () => new Date().toISOString();
  const server: MatchDraftServer = {
    players,
    row: draft
      ? { version: 1, date, state: draft, updatedAt: now() }
      : { version: 0, date: null, state: null, updatedAt: null },
    puts: [],
    commits: [],
    gets: 0,
    on: { get: [], put: [], commit: [], players: [] },
    draft: () => server.row.state as DraftState,
    writeByOther(next, rowDate = server.row.date ?? localToday()) {
      server.row = { version: server.row.version + 1, date: rowDate, state: next, updatedAt: now() };
    },
    handle(url, init = {}) {
      const path = String(url);
      const run = (queue: Responder[], respond: () => Response) => {
        const responder = queue.shift();
        return Promise.resolve().then(() => (responder ? responder(respond) : respond()));
      };
      if (path.startsWith('/api/players')) return run(server.on.players, () => jsonRes(server.players));
      if (path === MATCH_DRAFT_COMMIT_API_PATH) {
        const body = JSON.parse(String(init.body)) as CommitBody;
        server.commits.push({ body, draft: server.draft() });
        return run(server.on.commit, () => {
          if (body.expectedVersion !== server.row.version) return jsonRes({ error: 'conflict' }, 409);
          server.writeByOther(draftAfterCommit(server.draft()), body.date);
          return jsonRes({ matchNo: 1, ...server.row }, 201);
        });
      }
      if (path !== MATCH_DRAFT_API_PATH) return null;
      if (init.method !== 'PUT') {
        server.gets += 1;
        return run(server.on.get, () => jsonRes(server.row));
      }
      const body = JSON.parse(String(init.body)) as SaveBody;
      server.puts.push(body);
      return run(server.on.put, () => {
        if (!parseDraft(body.state).ok) return jsonRes({ error: '下書きの内容が不正です' }, 400);
        if (body.expectedVersion !== server.row.version) return jsonRes(server.row, 409);
        server.writeByOther(body.state, body.date);
        return jsonRes({ version: server.row.version, updatedAt: server.row.updatedAt });
      });
    },
  };
  return server;
}

/** 下書きの Provider 付きのラッパー（render・renderHook の wrapper に渡す） */
export function MatchDraftTestProvider({
  children,
  session,
}: {
  children: ReactNode;
  session?: Partial<AuthSession>;
}) {
  const value: AuthSession = {
    userId: 'test-user-id',
    orgId: 'test-org-id',
    role: 'editor',
    email: 'test@example.com',
    ...session,
  };
  return (
    <AuthProvider session={value}>
      <OrgProvider orgId={value.orgId}>
        <MatchDraftProvider>{children}</MatchDraftProvider>
      </OrgProvider>
    </AuthProvider>
  );
}

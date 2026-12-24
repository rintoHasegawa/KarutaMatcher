// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';

import { teamMatchRpcErrorResponse } from './team-match';

describe('teamMatchRpcErrorResponse', () => {
  test.each([
    ['team_match_pairs_conflict', 409, TEAM_MATCH_MESSAGES.pairsChanged],
    ['team_match_changed', 409, TEAM_MATCH_MESSAGES.changedByOthers],
    ['team_match_no_pairs', 400, TEAM_MATCH_MESSAGES.noPairs],
  ])('%s は %i（理由の分かる文言）', async (message, status, text) => {
    const res = teamMatchRpcErrorResponse({ message });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: text });
  });

  test('その他の DB エラーは 500 で，DB のエラー文を返さない', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = teamMatchRpcErrorResponse({ message: 'insert or update on table "matches" violates foreign key constraint' });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('foreign key');
    spy.mockRestore();
  });
});

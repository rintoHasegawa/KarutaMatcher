// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import { matchSaveRpcErrorResponse } from './match-save';

describe('matchSaveRpcErrorResponse', () => {
  test('DB 関数が権限なしで止めた（match_save_forbidden）なら 403', async () => {
    const res = matchSaveRpcErrorResponse({ message: 'match_save_forbidden' });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: '権限がありません' });
  });

  test('その他の DB エラーは 500 で，DB のエラー文を返さない', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = matchSaveRpcErrorResponse({
      message: 'insert on table "matches" violates foreign key constraint',
    });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('foreign key');
    spy.mockRestore();
  });
});

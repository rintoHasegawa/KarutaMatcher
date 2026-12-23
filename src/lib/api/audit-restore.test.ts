// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import { AUDIT_MESSAGES } from '@/constants/audit';

import { restoreErrorResponse } from './audit-restore';

describe('restoreErrorResponse', () => {
  test.each([
    ['restore_forbidden', 403, '権限がありません'],
    ['restore_invalid_argument', 400, AUDIT_MESSAGES.invalidRequest],
    ['restore_too_old', 400, AUDIT_MESSAGES.restoreTooOld],
    ['restore_too_large', 400, AUDIT_MESSAGES.restoreTooLarge],
    ['restore_stale', 409, AUDIT_MESSAGES.restoreStale],
    ['restore_failed', 409, AUDIT_MESSAGES.restoreRowsFailed],
  ])('%s は %i（理由の分かる文言）', async (message, status, text) => {
    const res = restoreErrorResponse({ message });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: text });
  });

  test('その他の DB エラーは 500 で，DB のエラー文を返さない', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = restoreErrorResponse({ message: 'duplicate key value violates unique constraint "x"' });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('duplicate key');
    spy.mockRestore();
  });
});

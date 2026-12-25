// @vitest-environment node
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import { describe, expect, test } from 'vitest';

import { attendanceAnswerPath } from '@/constants/attendance';

import nextConfig from './next.config';

/** next.config.ts の headers() を Next.js と同じ規則で当てはめた，そのパスのレスポンスヘッダー */
async function headersFor(pathname: string): Promise<Headers> {
  const response = await unstable_getResponseFromNextConfig({ url: `https://example.com${pathname}`, nextConfig });
  return response.headers;
}

const ANSWER_PATH = attendanceAnswerPath('abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q');

describe('セキュリティヘッダー', () => {
  test.each(['/', '/login', '/o/org-1/players', '/oauth/consent', '/api/players', ANSWER_PATH])(
    '%s に共通のヘッダーが付く',
    async (pathname) => {
      const headers = await headersFor(pathname);

      expect(headers.get('X-Frame-Options')).toBe('DENY');
      expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(headers.get('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=()');
      expect(headers.get('Strict-Transport-Security')).toBe('max-age=31536000');
      const directives = headers.get('Content-Security-Policy')?.split(/;\s*/);
      expect(directives).toEqual(
        expect.arrayContaining(["frame-ancestors 'none'", "base-uri 'self'", "object-src 'none'"]),
      );
    },
  );

  test('form-action を付けない（同意画面のフォームから AI クライアントの URL へ転送できなくなる）', async () => {
    const headers = await headersFor('/oauth/consent');
    expect(headers.get('Content-Security-Policy')).not.toContain('form-action');
  });
});

describe('Referrer-Policy', () => {
  test('回答用ページでは no-referrer で上書きする（URL のトークンを外部に渡さない）', async () => {
    expect((await headersFor(ANSWER_PATH)).get('Referrer-Policy')).toBe('no-referrer');
  });

  test.each(['/', '/ai-connections', '/api/players'])('%s では strict-origin-when-cross-origin', async (pathname) => {
    expect((await headersFor(pathname)).get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });
});

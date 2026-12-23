// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { STAGING_AUTH_REALM, STAGING_BYPASS_HEADER } from '@/constants/staging';

import {
  guardStagingAccess,
  isStagingRequestAuthorized,
  readStagingProtectionConfig,
  type StagingProtectionConfig,
} from './staging-protection';

// 仕様: SPEC_02「staging 環境のアクセス制限」

const PASSWORD = 'correct-horse-battery';
const BYPASS = 'bypass-secret-0123456789';

/** Authorization: Basic ヘッダーの値を UTF-8 で作る */
function basic(user: string, password: string, scheme = 'Basic'): string {
  return `${scheme} ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
}

function buildRequest(headers: Record<string, string> = {}, path = '/'): NextRequest {
  return new NextRequest(new URL(path, 'http://localhost:3000'), { headers });
}

function setEnv(password: string | undefined, bypass: string | undefined) {
  vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', password as string);
  vi.stubEnv('STAGING_BYPASS_SECRET', bypass as string);
}

beforeEach(() => {
  // 実行環境に値が入っていても結果が変わらないよう、既定は未設定に揃える
  setEnv(undefined, undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('定数', () => {
  test('通り抜けヘッダー名は x-staging-bypass', () => {
    expect(STAGING_BYPASS_HEADER).toBe('x-staging-bypass');
  });

  test('realm は KarutaMatcher staging', () => {
    expect(STAGING_AUTH_REALM).toBe('KarutaMatcher staging');
  });
});

describe('readStagingProtectionConfig: 有効になる条件', () => {
  test('どちらも未設定なら null（保護しない．本番・ローカル）', () => {
    expect(readStagingProtectionConfig()).toBeNull();
  });

  test('どちらも空文字なら null', () => {
    setEnv('', '');
    expect(readStagingProtectionConfig()).toBeNull();
  });

  test('パスワードだけ設定されていれば有効（通り抜けは無し）', () => {
    setEnv(PASSWORD, undefined);
    expect(readStagingProtectionConfig()).toEqual({ password: PASSWORD, bypassSecret: null });
  });

  test('パスワードだけ設定され通り抜けが空文字でも有効', () => {
    setEnv(PASSWORD, '');
    expect(readStagingProtectionConfig()).toEqual({ password: PASSWORD, bypassSecret: null });
  });

  test('通り抜けだけ設定されていれば有効（パスワードは無し）', () => {
    setEnv(undefined, BYPASS);
    expect(readStagingProtectionConfig()).toEqual({ password: null, bypassSecret: BYPASS });
  });

  test('通り抜けだけ設定されパスワードが空文字でも有効', () => {
    setEnv('', BYPASS);
    expect(readStagingProtectionConfig()).toEqual({ password: null, bypassSecret: BYPASS });
  });

  test('両方設定されていれば両方を返す', () => {
    setEnv(PASSWORD, BYPASS);
    expect(readStagingProtectionConfig()).toEqual({ password: PASSWORD, bypassSecret: BYPASS });
  });

  test('環境変数は呼び出しごとに読む', () => {
    expect(readStagingProtectionConfig()).toBeNull();
    setEnv(PASSWORD, undefined);
    expect(readStagingProtectionConfig()).not.toBeNull();
  });
});

describe('isStagingRequestAuthorized', () => {
  const both: StagingProtectionConfig = { password: PASSWORD, bypassSecret: BYPASS };
  const passwordOnly: StagingProtectionConfig = { password: PASSWORD, bypassSecret: null };
  const bypassOnly: StagingProtectionConfig = { password: null, bypassSecret: BYPASS };

  async function check(headers: Record<string, string>, config: StagingProtectionConfig) {
    return isStagingRequestAuthorized(new Headers(headers), config);
  }

  describe('通り抜けヘッダー', () => {
    test('シークレットと一致すれば通る', async () => {
      expect(await check({ [STAGING_BYPASS_HEADER]: BYPASS }, both)).toBe(true);
    });

    test('ヘッダー名の大文字小文字は問わない（HTTP ヘッダーの仕様）', async () => {
      expect(await check({ 'X-Staging-Bypass': BYPASS }, both)).toBe(true);
    });

    test('通り抜けだけ設定でもシークレットと一致すれば通る', async () => {
      expect(await check({ [STAGING_BYPASS_HEADER]: BYPASS }, bypassOnly)).toBe(true);
    });

    test('末尾 1 バイトだけ違うと通らない', async () => {
      const wrong = BYPASS.slice(0, -1) + (BYPASS.endsWith('9') ? '8' : '9');
      expect(await check({ [STAGING_BYPASS_HEADER]: wrong }, both)).toBe(false);
    });

    test('先頭 1 バイトだけ違うと通らない', async () => {
      const wrong = 'c' + BYPASS.slice(1);
      expect(await check({ [STAGING_BYPASS_HEADER]: wrong }, both)).toBe(false);
    });

    test('前方一致（短い）では通らない', async () => {
      expect(await check({ [STAGING_BYPASS_HEADER]: BYPASS.slice(0, -1) }, both)).toBe(false);
    });

    test('後ろに余分な文字が付く（長い）と通らない', async () => {
      expect(await check({ [STAGING_BYPASS_HEADER]: BYPASS + 'x' }, both)).toBe(false);
    });

    test('空のヘッダーでは通らない', async () => {
      expect(await check({ [STAGING_BYPASS_HEADER]: '' }, both)).toBe(false);
    });

    test('パスワードだけ設定のとき，通り抜けヘッダーは任意の値で通らない', async () => {
      expect(await check({ [STAGING_BYPASS_HEADER]: BYPASS }, passwordOnly)).toBe(false);
      expect(await check({ [STAGING_BYPASS_HEADER]: 'anything' }, passwordOnly)).toBe(false);
    });

    test('パスワードだけ設定のとき，空の通り抜けヘッダーで通らない', async () => {
      expect(await check({ [STAGING_BYPASS_HEADER]: '' }, passwordOnly)).toBe(false);
    });

    test('パスワードだけ設定のとき，パスワードと同じ値の通り抜けヘッダーでも通らない', async () => {
      expect(await check({ [STAGING_BYPASS_HEADER]: PASSWORD }, passwordOnly)).toBe(false);
    });

    test('通り抜けにパスワードの値を入れても通らない（手段の取り違え）', async () => {
      expect(await check({ [STAGING_BYPASS_HEADER]: PASSWORD }, both)).toBe(false);
    });
  });

  describe('Basic 認証', () => {
    test('パスワードが一致すれば通る', async () => {
      expect(await check({ authorization: basic('user', PASSWORD) }, both)).toBe(true);
    });

    test('パスワードだけ設定でも一致すれば通る', async () => {
      expect(await check({ authorization: basic('user', PASSWORD) }, passwordOnly)).toBe(true);
    });

    test.each(['', 'admin', 'ユーザー', 'any name'])('ユーザー名は問わない（%j）', async (user) => {
      expect(await check({ authorization: basic(user, PASSWORD) }, both)).toBe(true);
    });

    test.each(['basic', 'BASIC', 'bAsIc'])(
      'スキーム名の大文字小文字は問わない（%s）',
      async (scheme) => {
        expect(await check({ authorization: basic('u', PASSWORD, scheme) }, both)).toBe(true);
      },
    );

    test('パスワードに : を含んでよい（最初の : でユーザー名と分ける）', async () => {
      const pw = 'a:b:c';
      const config = { password: pw, bypassSecret: null };
      expect(await check({ authorization: basic('user', pw) }, config)).toBe(true);
      // 2 つ目以降の : で分けた場合のパスワードでは通らない
      expect(await check({ authorization: basic('user', 'b:c') }, config)).toBe(false);
    });

    test('UTF-8 のパスワードで通る', async () => {
      const pw = 'かるた百人一首🎴';
      const config = { password: pw, bypassSecret: null };
      expect(await check({ authorization: basic('ユーザー', pw) }, config)).toBe(true);
    });

    test('末尾 1 バイトだけ違うと通らない', async () => {
      const wrong = PASSWORD.slice(0, -1) + 'X';
      expect(await check({ authorization: basic('user', wrong) }, both)).toBe(false);
    });

    test('先頭 1 バイトだけ違うと通らない', async () => {
      const wrong = 'X' + PASSWORD.slice(1);
      expect(await check({ authorization: basic('user', wrong) }, both)).toBe(false);
    });

    test('短い（前方一致）と通らない', async () => {
      expect(await check({ authorization: basic('user', PASSWORD.slice(0, -1)) }, both)).toBe(
        false,
      );
    });

    test('長い（余分な文字付き）と通らない', async () => {
      expect(await check({ authorization: basic('user', PASSWORD + 'x') }, both)).toBe(false);
    });

    test('大文字小文字が違うと通らない', async () => {
      expect(await check({ authorization: basic('user', PASSWORD.toUpperCase()) }, both)).toBe(
        false,
      );
    });

    test('パスワードをユーザー名側に入れても通らない', async () => {
      expect(await check({ authorization: basic(PASSWORD, 'wrong') }, both)).toBe(false);
    });

    test('空のパスワードでは通らない', async () => {
      expect(await check({ authorization: basic('user', '') }, both)).toBe(false);
    });

    test('通り抜けだけ設定のとき，シークレットと同じパスワードの Basic でも通らない', async () => {
      expect(await check({ authorization: basic('user', BYPASS) }, bypassOnly)).toBe(false);
    });

    test('通り抜けだけ設定のとき，空のパスワードの Basic で通らない', async () => {
      expect(await check({ authorization: basic('user', '') }, bypassOnly)).toBe(false);
    });

    test('Basic のパスワードに通り抜けシークレットを入れても通らない（手段の取り違え）', async () => {
      expect(await check({ authorization: basic('user', BYPASS) }, both)).toBe(false);
    });

    test.each([
      ['Bearer スキーム', `Bearer ${PASSWORD}`],
      ['スキーム無しの base64', Buffer.from(`u:${PASSWORD}`).toString('base64')],
      ['平文のパスワード', `Basic u:${PASSWORD}`],
      [': を含まない資格情報', `Basic ${Buffer.from(PASSWORD).toString('base64')}`],
      ['base64 として不正', 'Basic !!!!'],
      ['値が空', 'Basic '],
    ])('形式が不正なら通らない（%s）', async (_label, header) => {
      expect(await check({ authorization: header }, both)).toBe(false);
    });
  });

  test('ヘッダーが何も無ければ通らない', async () => {
    expect(await check({}, both)).toBe(false);
    expect(await check({}, passwordOnly)).toBe(false);
    expect(await check({}, bypassOnly)).toBe(false);
  });

  test('通り抜けが誤りでも Basic が正しければ通る（どちらか一方で通れる）', async () => {
    expect(
      await check(
        { [STAGING_BYPASS_HEADER]: 'wrong', authorization: basic('user', PASSWORD) },
        both,
      ),
    ).toBe(true);
  });

  test('Basic が誤りでも通り抜けが正しければ通る', async () => {
    expect(
      await check({ [STAGING_BYPASS_HEADER]: BYPASS, authorization: basic('user', 'wrong') }, both),
    ).toBe(true);
  });
});

describe('guardStagingAccess', () => {
  async function expectUnauthorized(res: Response | null) {
    expect(res).not.toBeNull();
    expect(res!.status).toBe(401);
    const wwwAuth = res!.headers.get('www-authenticate');
    expect(wwwAuth).toMatch(/^Basic /);
    expect(wwwAuth).toContain('realm="KarutaMatcher staging"');
    expect(wwwAuth).toContain('charset="UTF-8"');
    expect(res!.headers.get('cache-control')).toBe('no-store');
    expect(await res!.text()).toBe('Authentication required');
  }

  test('保護が無効（どちらも未設定）なら何もヘッダーが無くても null（素通り）', async () => {
    expect(await guardStagingAccess(buildRequest())).toBeNull();
  });

  test('保護が無効（どちらも空文字）なら null', async () => {
    setEnv('', '');
    expect(await guardStagingAccess(buildRequest())).toBeNull();
  });

  test('保護が無効なら誤った資格情報が付いていても null', async () => {
    expect(
      await guardStagingAccess(
        buildRequest({ [STAGING_BYPASS_HEADER]: 'x', authorization: basic('u', 'x') }),
      ),
    ).toBeNull();
  });

  test('両方設定で資格情報が無ければ 401', async () => {
    setEnv(PASSWORD, BYPASS);
    await expectUnauthorized(await guardStagingAccess(buildRequest()));
  });

  test('パスワードだけ設定で資格情報が無ければ 401（片方だけでも保護は外れない）', async () => {
    setEnv(PASSWORD, undefined);
    await expectUnauthorized(await guardStagingAccess(buildRequest()));
  });

  test('通り抜けだけ設定で資格情報が無ければ 401', async () => {
    setEnv(undefined, BYPASS);
    await expectUnauthorized(await guardStagingAccess(buildRequest()));
  });

  test('誤ったパスワードなら 401', async () => {
    setEnv(PASSWORD, BYPASS);
    await expectUnauthorized(
      await guardStagingAccess(buildRequest({ authorization: basic('u', 'wrong') })),
    );
  });

  test('誤った通り抜けシークレットなら 401', async () => {
    setEnv(PASSWORD, BYPASS);
    await expectUnauthorized(
      await guardStagingAccess(buildRequest({ [STAGING_BYPASS_HEADER]: 'wrong' })),
    );
  });

  test('パスワードだけ設定で通り抜けヘッダー（任意値）なら 401', async () => {
    setEnv(PASSWORD, undefined);
    await expectUnauthorized(
      await guardStagingAccess(buildRequest({ [STAGING_BYPASS_HEADER]: PASSWORD })),
    );
  });

  test('通り抜けだけ設定でシークレットと同じパスワードの Basic なら 401', async () => {
    setEnv(undefined, BYPASS);
    await expectUnauthorized(
      await guardStagingAccess(buildRequest({ authorization: basic('u', BYPASS) })),
    );
  });

  test('正しいパスワードなら null（通す）', async () => {
    setEnv(PASSWORD, BYPASS);
    expect(
      await guardStagingAccess(buildRequest({ authorization: basic('u', PASSWORD) })),
    ).toBeNull();
  });

  test('正しい通り抜けシークレットなら null（通す）', async () => {
    setEnv(PASSWORD, BYPASS);
    expect(await guardStagingAccess(buildRequest({ [STAGING_BYPASS_HEADER]: BYPASS }))).toBeNull();
  });
});

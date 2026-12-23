// @vitest-environment node
import { createHash } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import { generateAnswerToken, hashAnswerToken, isAnswerToken } from './answer-token';

/**
 * 仕様（SPEC_02「出欠の回答用 URL（ログインしない回答）」，SPEC_01「attendance_answer_links」）:
 * トークンは crypto.randomBytes(32) の base64url（43 文字）．DB はトークンの SHA-256（16 進 64 桁）で引く．
 * 形の違う値は DB に問い合わせずに 404 にする
 */
describe('generateAnswerToken', () => {
  test('base64url の 43 文字（32 バイト）', () => {
    const token = generateAnswerToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
  });

  test('作るたびに違う値になる', () => {
    const tokens = new Set(Array.from({ length: 100 }, () => generateAnswerToken()));
    expect(tokens.size).toBe(100);
  });

  test('作ったトークンは isAnswerToken を満たす', () => {
    for (let i = 0; i < 50; i++) expect(isAnswerToken(generateAnswerToken())).toBe(true);
  });
});

describe('hashAnswerToken', () => {
  test('SHA-256 の 16 進 64 桁（小文字）', () => {
    const token = 'a'.repeat(43);
    const hash = hashAnswerToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(createHash('sha256').update(token).digest('hex'));
  });

  test('既知の値: 空文字の SHA-256', () => {
    expect(hashAnswerToken('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  test('同じトークンは同じ値，違うトークンは違う値', () => {
    const a = generateAnswerToken();
    const b = generateAnswerToken();
    expect(hashAnswerToken(a)).toBe(hashAnswerToken(a));
    expect(hashAnswerToken(a)).not.toBe(hashAnswerToken(b));
  });

  test('トークンそのものを含まない', () => {
    const token = generateAnswerToken();
    expect(hashAnswerToken(token)).not.toContain(token);
  });
});

describe('isAnswerToken', () => {
  test('base64url の 43 文字は受け付ける', () => {
    expect(isAnswerToken('A'.repeat(43))).toBe(true);
    expect(isAnswerToken(`${'aZ09_-'.repeat(7)}x`)).toBe(true);
  });

  test.each([
    ['42 文字', 'a'.repeat(42)],
    ['44 文字', 'a'.repeat(44)],
    ['空', ''],
    ['base64 の + を含む', `${'a'.repeat(42)}+`],
    ['base64 の / を含む', `${'a'.repeat(42)}/`],
    ['パディング = を含む', `${'a'.repeat(42)}=`],
    ['. を含む', `${'a'.repeat(42)}.`],
    ['空白を含む', `${'a'.repeat(42)} `],
    ['改行を末尾に含む', `${'a'.repeat(43)}\n`],
    ['全角文字を含む', `${'a'.repeat(42)}ａ`],
  ])('%s は受け付けない', (_, v) => {
    expect(isAnswerToken(v)).toBe(false);
  });

  test.each([null, undefined, 123, {}, ['a'.repeat(43)]])('文字列でない %j は受け付けない', (v) => {
    expect(isAnswerToken(v)).toBe(false);
  });
});

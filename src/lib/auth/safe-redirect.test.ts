// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { ORGANIZATIONS_PATH } from '@/constants/org';

import { safeRedirectPath } from './safe-redirect';

// 仕様: SPEC_02「ログイン後の戻り先（redirectTo）」（Issue #265．オープンリダイレクト対策）
// `/` で始まり `//` で始まらず，制御文字・バックスラッシュを含まず，
// 解決した URL のオリジンが自分のオリジンと一致する値だけを受け付け，
// それ以外は既定の戻り先（/organizations）に置き換える．

const ORIGIN = 'https://app.example.com';

describe('safeRedirectPath', () => {
  describe('アプリ内のパスはそのまま受け付ける', () => {
    test.each([
      ['/organizations'],
      ['/'],
      ['/players'],
      ['/o/123e4567-e89b-12d3-a456-426614174000/history'],
      ['/oauth/consent?authorization_id=abc'],
      ['/oauth/consent?authorization_id=abc&x=1'],
      ['/o/abc/history#section'],
      ['/o/abc/history?tab=1#section'],
    ])('%s', (value) => {
      expect(safeRedirectPath(value, ORIGIN)).toBe(value);
    });

    test('クエリの値に // や外部 URL を含んでいてもパスがアプリ内なら受け付ける', () => {
      const value = '/players?next=https://evil.example#//evil.example';
      expect(safeRedirectPath(value, ORIGIN)).toBe(value);
    });

    test('オリジンにポートが付いていても判定できる', () => {
      expect(
        safeRedirectPath('/oauth/consent?authorization_id=abc', 'http://localhost:3000'),
      ).toBe('/oauth/consent?authorization_id=abc');
    });
  });

  describe('値が無いときは既定の戻り先にする', () => {
    test.each([[null], [undefined], ['']])('%s', (value) => {
      expect(safeRedirectPath(value, ORIGIN)).toBe(ORGANIZATIONS_PATH);
    });
  });

  describe('/ で始まらない値は既定の戻り先に置き換える', () => {
    test.each([
      ['@evil.example'],
      ['@evil.example/path'],
      ['.evil.example'],
      ['evil.example'],
      ['https://evil.example'],
      ['http://evil.example/organizations'],
      ['javascript:alert(1)'],
      ['data:text/html,<script>alert(1)</script>'],
      ['organizations'],
      [' /organizations'],
    ])('%s', (value) => {
      expect(safeRedirectPath(value, ORIGIN)).toBe(ORGANIZATIONS_PATH);
    });
  });

  describe('// で始まる値（プロトコル相対 URL）は既定の戻り先に置き換える', () => {
    test.each([['//evil.example'], ['//evil.example/organizations'], ['///evil.example']])(
      '%s',
      (value) => {
        expect(safeRedirectPath(value, ORIGIN)).toBe(ORGANIZATIONS_PATH);
      },
    );
  });

  describe('バックスラッシュを含む値は既定の戻り先に置き換える', () => {
    test.each([
      ['/\\evil.example'],
      ['/\\\\evil.example'],
      ['\\\\evil.example'],
      ['/players\\..\\evil'],
    ])('%s', (value) => {
      expect(safeRedirectPath(value, ORIGIN)).toBe(ORGANIZATIONS_PATH);
    });
  });

  describe('制御文字（C0・DEL）を含む値は既定の戻り先に置き換える', () => {
    test.each([
      ['タブ', '/\t/evil.example'],
      ['改行 LF', '/\n/evil.example'],
      ['改行 CR', '/\r/evil.example'],
      ['NUL', '/organizations\u0000'],
      ['末尾の改行', '/organizations\n'],
      ['US (0x1f)', '/\u001f/evil.example'],
      ['DEL (0x7f)', '/\u007f/evil.example'],
    ])('%s', (_label, value) => {
      expect(safeRedirectPath(value, ORIGIN)).toBe(ORGANIZATIONS_PATH);
    });
  });

  describe('URL エンコードされた値', () => {
    test.each([['%2F%2Fevil.example'], ['%2f%2fevil.example'], ['%40evil.example'], ['%5C%5Cevil.example']])(
      '/ で始まらない %s は既定の戻り先に置き換える',
      (value) => {
        expect(safeRedirectPath(value, ORIGIN)).toBe(ORGANIZATIONS_PATH);
      },
    );

    test.each([['/%2F%2Fevil.example'], ['/%5Cevil.example'], ['/%09/evil.example']])(
      '/ で始まりエンコードされたままの %s は外部オリジンへ解決されない',
      (value) => {
        const result = safeRedirectPath(value, ORIGIN);
        expect(result.startsWith('/')).toBe(true);
        expect(result.startsWith('//')).toBe(false);
        expect(new URL(`${ORIGIN}${result}`).origin).toBe(ORIGIN);
      },
    );
  });

  describe('戻り値は常にアプリ内のパスになる', () => {
    // 戻り値はオリジンに連結して使うが，戻り値自体も `/` で始まり `//` で始まらない
    // （プロトコル相対 URL にならない）ことを求める
    test.each([
      ['/organizations'],
      ['/oauth/consent?authorization_id=abc'],
      ['//evil.example'],
      ['@evil.example'],
      ['/.//evil.example'],
      ['/a/../..//evil.example'],
      ['/%2F%2Fevil.example'],
    ])('%s', (value) => {
      const result = safeRedirectPath(value, ORIGIN);
      expect(result.startsWith('/')).toBe(true);
      expect(result.startsWith('//')).toBe(false);
      expect(new URL(`${ORIGIN}${result}`).origin).toBe(ORIGIN);
      expect(new URL(result, ORIGIN).origin).toBe(ORIGIN);
    });
  });
});

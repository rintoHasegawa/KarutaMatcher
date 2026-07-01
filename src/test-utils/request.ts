import { NextRequest } from 'next/server';

/**
 * テスト用: URL と任意の RequestInit から NextRequest を組み立てる共通ヘルパー。
 *
 * 各ルートの route.test.ts に散在していた
 * `new NextRequest(new Request(url, init))` の構築を集約する。
 */
export function makeRequest(url: string, init?: RequestInit): NextRequest {
  return new NextRequest(new Request(url, init));
}

import { NextResponse } from 'next/server';

/**
 * エラー（Supabase の PostgrestError 等、message を持つオブジェクト）を
 * 500 エラーレスポンスに変換する共通ヘルパー。
 *
 * API ルートで頻出する `NextResponse.json({ error: e.message }, { status: 500 })`
 * を集約する。ステータスやメッセージが異なる場合は各ルートで個別に応答する。
 */
export function serverError(error: { message: string }): NextResponse {
  return NextResponse.json({ error: error.message }, { status: 500 });
}

import { NextResponse } from 'next/server';

import { API_MESSAGES } from '@/constants/messages';

/** 本文が { error: message } のエラーレスポンスを返す（500 は {@link serverError} を使う） */
export function errorResponse(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/**
 * エラー（Supabase の PostgrestError 等、message を持つオブジェクト）を
 * 500 エラーレスポンスに変換する共通ヘルパー。
 *
 * DB のエラー文（制約名・テーブル名等）は内部情報のためクライアントに返さない。
 * 詳細は console.error でサーバーログに出し、本文は定型文（API_MESSAGES.unexpectedError）とする。
 * ステータスやメッセージが異なる場合は各ルートで個別に応答する。
 */
export function serverError(error: { message: string }): NextResponse {
  console.error('API server error:', error);
  return NextResponse.json({ error: API_MESSAGES.unexpectedError }, { status: 500 });
}

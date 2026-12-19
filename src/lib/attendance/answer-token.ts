import { createHash, randomBytes } from 'node:crypto';

import { ATTENDANCE_ANSWER_TOKEN_BYTES, ATTENDANCE_ANSWER_TOKEN_PATTERN } from '@/constants/attendance';

/**
 * 回答用 URL のトークンを作る（暗号論的乱数 32 バイトの base64url．43 文字）．
 * 知っている人だけが回答・閲覧できるため，推測できない長さにする
 */
export function generateAnswerToken(): string {
  return randomBytes(ATTENDANCE_ANSWER_TOKEN_BYTES).toString('base64url');
}

/**
 * トークンの SHA-256（16 進 64 桁）．DB はこの値で引く（attendance_answer_links.token_hash）．
 * 生のトークンで引くと，索引の探索時間の差からトークンを 1 文字ずつ推測される余地が残るため
 */
export function hashAnswerToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** 値が回答用 URL のトークンの形か（形の違う値は DB に問い合わせずに 404 にする） */
export function isAnswerToken(value: unknown): value is string {
  return typeof value === 'string' && ATTENDANCE_ANSWER_TOKEN_PATTERN.test(value);
}

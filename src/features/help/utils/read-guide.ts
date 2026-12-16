import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * 使い方ガイドの元になる Markdown のパス（リポジトリ直下からの相対）。
 * /help（人向けの HTML）と /llms.txt（AI 向けのテキスト）の両方がこの 1 ファイルを読むため、
 * 内容を変えるときはここだけを直せばよい
 */
const GUIDE_FILE_PATH = path.join('src', 'features', 'help', 'content', 'guide.md');

/**
 * 使い方ガイドの Markdown を読み込む（サーバー側専用）。
 * 呼び出し元のページ・Route Handler はビルド時に静的生成されるため、実行時にはファイルを読まない
 * @returns ガイドの Markdown 本文
 */
export async function readGuide(): Promise<string> {
  return readFile(path.join(process.cwd(), GUIDE_FILE_PATH), 'utf-8');
}

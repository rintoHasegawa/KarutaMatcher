/**
 * 使い方ガイド（ヘルプページ）のパス。
 * ログイン前に使い方を確かめたい人や、AI にガイドを読ませたい人のため未ログインでも閲覧できる公開パスとする
 */
export const HELP_PATH = '/help';

/**
 * 使い方ガイドの AI 向けテキスト（llms.txt の慣例に沿った Markdown）のパス。
 * AI クライアントは Cookie を持たずに取得するため、未ログインでも取得できる公開パスとする
 */
export const LLMS_TXT_PATH = '/llms.txt';

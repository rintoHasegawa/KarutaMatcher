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

/**
 * 使い方ガイドの節（/help/<slug> の各ページ）。
 * guide.md の H2 見出し（title）と URL の slug の対応はここだけで定義し、
 * proxy の公開判定（実在する節だけを公開する）と各ページの静的生成の両方がこれを使う。
 * 並びは guide.md の H2 の順と一致させる（前後の節への移動に使う）。
 * guide.md の H2 を変えたときはここも直す（ずれるとビルド時の分割でエラーになる）
 */
export const HELP_SECTIONS = [
  { slug: 'getting-started', title: 'はじめに' },
  { slug: 'roles', title: '権限' },
  { slug: 'login', title: 'ログインとかるた会' },
  { slug: 'members', title: 'メンバーの招待と権限' },
  { slug: 'players', title: '選手管理' },
  { slug: 'settings', title: '区分とソート順の設定' },
  { slug: 'attendance', title: '出欠' },
  { slug: 'match-decision', title: '対戦を決める' },
  { slug: 'history', title: '対戦履歴' },
  { slug: 'statistics', title: '統計' },
  { slug: 'change-history', title: '変更履歴' },
  { slug: 'faq', title: 'よくある質問' },
] as const;

/** 使い方ガイドの節 */
export type HelpSection = (typeof HELP_SECTIONS)[number];

/** 使い方ガイドの節の slug */
export type HelpSectionSlug = HelpSection['slug'];

/**
 * 使い方ガイドの節のページのパスを組み立てる
 * @param slug 節の slug
 * @returns `/help/<slug>`
 */
export function helpSectionPath(slug: HelpSectionSlug): string {
  return `${HELP_PATH}/${slug}`;
}

const HELP_SECTION_PATHS: ReadonlySet<string> = new Set(
  HELP_SECTIONS.map((section) => helpSectionPath(section.slug)),
);

/**
 * 実在する節のページのパスかどうか（proxy の公開判定用）。
 * 任意の /help/* を公開しないよう、HELP_SECTIONS にある節のパスとの完全一致で判定する
 * @param pathname リクエストのパス
 */
export function isHelpSectionPath(pathname: string): boolean {
  return HELP_SECTION_PATHS.has(pathname);
}

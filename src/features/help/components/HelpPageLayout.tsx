import Link from 'next/link';

import { HELP_PATH, helpSectionPath, type HelpSection } from '@/constants/help';
import { ORGANIZATIONS_PATH } from '@/constants/org';

/**
 * 使い方ガイドの各ページ（目次・節）の共通の枠（上部のアプリへ戻る導線・目次へのリンクを含む）。
 * ページは静的生成でログイン状態を知らないため、「アプリへ戻る」はかるた会一覧へ送る
 * （未ログインなら proxy がログイン画面へ転送する）
 */
export function HelpPageLayout({
  showTocLink,
  children,
}: {
  /** 上部に「目次」へのリンクを出すか（目次のページ自身では出さない） */
  showTocLink: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 text-sm leading-7 text-gray-800">
      <nav
        aria-label="使い方ガイドのナビゲーション"
        className="mb-8 flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-sm"
      >
        <Link href={ORGANIZATIONS_PATH} className="text-blue-600 hover:underline">
          ← アプリへ戻る
        </Link>
        {showTocLink && (
          <Link href={HELP_PATH} className="text-blue-600 hover:underline">
            使い方ガイドの目次
          </Link>
        )}
      </nav>
      {children}
    </div>
  );
}

/** 使い方ガイドの節の一覧（目次） */
export function HelpToc({ sections }: { sections: readonly HelpSection[] }) {
  return (
    <nav aria-label="使い方ガイドの目次" className="mt-10">
      <h2 className="border-b pb-1 text-xl font-bold">目次</h2>
      <ol className="mt-4 grid gap-2 sm:grid-cols-2">
        {sections.map((section, i) => (
          <li key={section.slug}>
            <Link
              href={helpSectionPath(section.slug)}
              className="block rounded border border-gray-200 bg-white px-4 py-3 text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-50"
            >
              <span className="mr-2 text-gray-500">{i + 1}.</span>
              {section.title}
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** 節のページの末尾に置く、前後の節と目次への移動リンク */
export function HelpSectionPager({
  prev,
  next,
}: {
  prev: HelpSection | undefined;
  next: HelpSection | undefined;
}) {
  return (
    <nav
      aria-label="前後の節"
      className="mt-12 grid grid-cols-1 gap-3 border-t pt-6 sm:grid-cols-3 sm:items-center"
    >
      <div>
        {prev && (
          <Link
            href={helpSectionPath(prev.slug)}
            rel="prev"
            className="text-blue-600 hover:underline"
          >
            ← 前: {prev.title}
          </Link>
        )}
      </div>
      <div className="sm:text-center">
        <Link href={HELP_PATH} className="text-blue-600 hover:underline">
          目次へ
        </Link>
      </div>
      <div className="sm:text-right">
        {next && (
          <Link
            href={helpSectionPath(next.slug)}
            rel="next"
            className="text-blue-600 hover:underline"
          >
            次: {next.title} →
          </Link>
        )}
      </div>
    </nav>
  );
}

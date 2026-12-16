import type { Metadata } from 'next';
import Link from 'next/link';

import { HELP_SECTIONS, LLMS_TXT_PATH } from '@/constants/help';
import { GuideMarkdown } from '@/features/help/components/GuideMarkdown';
import { HelpPageLayout, HelpToc } from '@/features/help/components/HelpPageLayout';
import { readSplitGuide } from '@/features/help/utils/split-guide';

export const metadata: Metadata = {
  title: '使い方ガイド | KarutaMatcher',
};

/**
 * 使い方ガイドの目次（未ログインでも閲覧できる公開ページ）。
 * 本文は src/features/help/content/guide.md にあり、H2 より前の冒頭（H1 と要約）をここに、
 * 各節は /help/<slug> のページに分けて表示する（/llms.txt は分割せず全文を返す）。
 * 使い方だけを載せ、ユーザーのデータは含めないため、ビルド時に静的生成される
 */
export default async function HelpPage() {
  const { intro } = await readSplitGuide();

  return (
    <HelpPageLayout showTocLink={false}>
      <GuideMarkdown markdown={intro} />

      <HelpToc sections={HELP_SECTIONS} />

      <p className="mt-10 rounded border border-gray-200 bg-gray-50 px-4 py-3 text-xs text-gray-600">
        AI アシスタントに使い方を質問するときは、
        <a href={LLMS_TXT_PATH} className="text-blue-600 underline">
          AI に渡す用のテキスト（{LLMS_TXT_PATH}）
        </a>
        の URL か内容を渡してください（ガイド全体が 1 つのテキストにまとまっています）。
      </p>

      <p className="mt-10">
        <Link href="/" className="text-blue-600 underline">
          トップページへ戻る
        </Link>
      </p>
    </HelpPageLayout>
  );
}

import type { Metadata } from 'next';
import Link from 'next/link';

import { LLMS_TXT_PATH } from '@/constants/help';
import { GuideMarkdown } from '@/features/help/components/GuideMarkdown';
import { readGuide } from '@/features/help/utils/read-guide';

export const metadata: Metadata = {
  title: '使い方ガイド | KarutaMatcher',
};

/**
 * 使い方ガイド（未ログインでも閲覧できる公開ページ）。
 * 本文は src/features/help/content/guide.md にあり、/llms.txt と同じ Markdown を描画する。
 * 使い方だけを載せ、ユーザーのデータは含めないため、ビルド時に静的生成される
 */
export default async function HelpPage() {
  const markdown = await readGuide();

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-12 text-sm leading-7 text-gray-800">
      <p className="mb-6 rounded border border-gray-200 bg-gray-50 px-4 py-3 text-xs text-gray-600">
        AI アシスタントに使い方を質問するときは、
        <a href={LLMS_TXT_PATH} className="text-blue-600 underline">
          AI に渡す用のテキスト（{LLMS_TXT_PATH}）
        </a>
        の URL か内容を渡してください。
      </p>

      <GuideMarkdown markdown={markdown} />

      <p className="mt-12">
        <Link href="/" className="text-blue-600 underline">
          トップページへ戻る
        </Link>
      </p>
    </div>
  );
}

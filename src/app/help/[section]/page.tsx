import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { HELP_SECTIONS } from '@/constants/help';
import { GuideMarkdown } from '@/features/help/components/GuideMarkdown';
import { HelpPageLayout, HelpSectionPager } from '@/features/help/components/HelpPageLayout';
import { readSplitGuide } from '@/features/help/utils/split-guide';

type Params = { section: string };

// HELP_SECTIONS にない節はビルド時に生成されないので 404 にする
// （未ログインなら proxy がその前にログイン画面へ転送する）
export const dynamicParams = false;

/** HELP_SECTIONS の節ごとにページを静的生成する */
export function generateStaticParams(): Params[] {
  return HELP_SECTIONS.map((section) => ({ section: section.slug }));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { section: slug } = await params;
  const section = HELP_SECTIONS.find((s) => s.slug === slug);
  return {
    title: section
      ? `${section.title} | 使い方ガイド | KarutaMatcher`
      : '使い方ガイド | KarutaMatcher',
  };
}

/**
 * 使い方ガイドの節のページ（/help/<slug>．未ログインでも閲覧できる公開ページ）。
 * guide.md を H2 見出しで分割した 1 節を表示し、前後の節・目次へ移れるようにする
 */
export default async function HelpSectionPage({ params }: { params: Promise<Params> }) {
  const { section: slug } = await params;
  const { sections } = await readSplitGuide();
  const index = sections.findIndex((s) => s.slug === slug);
  if (index === -1) notFound();

  return (
    <HelpPageLayout showTocLink>
      <p className="text-xs text-gray-500">KarutaMatcher 使い方ガイド</p>
      {/* 節の H2 がページの先頭に来るため、GuideMarkdown の H2 の上余白を打ち消す */}
      <div className="[&>h2:first-child]:mt-2">
        <GuideMarkdown markdown={sections[index].markdown} />
      </div>
      <HelpSectionPager prev={sections[index - 1]} next={sections[index + 1]} />
    </HelpPageLayout>
  );
}

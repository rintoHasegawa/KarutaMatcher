import { HELP_SECTIONS, type HelpSection } from '@/constants/help';

import { readGuide } from './read-guide';

/** 使い方ガイドの 1 つの節（H2 見出しから次の H2 の手前まで） */
export type GuideSection = HelpSection & {
  /** 節の Markdown（先頭の H2 見出しを含む） */
  markdown: string;
};

/** H2 見出しで分割した使い方ガイド */
export type SplitGuide = {
  /** 最初の H2 より前の部分（H1 と要約．目次のページに表示する） */
  intro: string;
  /** 節（HELP_SECTIONS と同じ順） */
  sections: GuideSection[];
};

const H2_PATTERN = /^## (.+?)\s*$/;
const CODE_FENCE_PATTERN = /^\s*(```|~~~)/;

/**
 * 使い方ガイドの Markdown を H2 見出しで節に分割する。
 * 見出しと HELP_SECTIONS（slug との対応）が 1 対 1・同じ順で対応しない場合は例外を投げ、
 * guide.md の見出しを変えたのに定数を直し忘れたことにビルド時に気付けるようにする
 * @param markdown ガイドの Markdown 全文
 * @returns 冒頭部分と節の一覧
 * @throws 見出しと HELP_SECTIONS が対応しない場合
 */
export function splitGuide(markdown: string): SplitGuide {
  const lines = markdown.split('\n');
  const chunks: { title: string; lines: string[] }[] = [];
  const introLines: string[] = [];
  let inCodeFence = false;

  for (const line of lines) {
    if (CODE_FENCE_PATTERN.test(line)) inCodeFence = !inCodeFence;
    const heading = inCodeFence ? null : H2_PATTERN.exec(line);
    if (heading) {
      chunks.push({ title: heading[1], lines: [line] });
    } else if (chunks.length === 0) {
      introLines.push(line);
    } else {
      chunks[chunks.length - 1].lines.push(line);
    }
  }

  const actualTitles = chunks.map((chunk) => chunk.title);
  const expectedTitles = HELP_SECTIONS.map((section) => section.title);
  if (
    actualTitles.length !== expectedTitles.length ||
    actualTitles.some((title, i) => title !== expectedTitles[i])
  ) {
    throw new Error(
      '使い方ガイド（guide.md）の H2 見出しが HELP_SECTIONS（src/constants/help.ts）と一致しません。' +
        `guide.md: [${actualTitles.join(', ')}] / HELP_SECTIONS: [${expectedTitles.join(', ')}]`,
    );
  }

  return {
    intro: introLines.join('\n').trim(),
    sections: HELP_SECTIONS.map((section, i) => ({
      ...section,
      markdown: chunks[i].lines.join('\n').trim(),
    })),
  };
}

/**
 * 使い方ガイドを読み込み、節に分割する（サーバー側専用．ビルド時の静的生成で呼ばれる）
 * @returns 冒頭部分と節の一覧
 */
export async function readSplitGuide(): Promise<SplitGuide> {
  return splitGuide(await readGuide());
}

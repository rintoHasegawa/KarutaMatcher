// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { HELP_SECTIONS } from '@/constants/help';

import { readGuide } from './read-guide';
import { readSplitGuide, splitGuide } from './split-guide';

/**
 * 仕様（SPEC_02「認証不要な公開エンドポイント」/ Issue #195）:
 * /help の各ページは guide.md を H2 見出しで分割して静的生成する．
 * H2 見出しと HELP_SECTIONS が一致しないとビルド時にエラーになる
 */

/** HELP_SECTIONS どおりの見出しを持つ Markdown を組み立てる */
function buildGuide(titles: readonly string[], intro = '# ガイド\n\n> 要約'): string {
  return [intro, ...titles.map((t) => `## ${t}\n\n${t}の本文`)].join('\n\n') + '\n';
}

const TITLES = HELP_SECTIONS.map((s) => s.title);

describe('splitGuide', () => {
  test('H2 ごとに HELP_SECTIONS と同じ順の節に分割する（slug・title を持つ）', () => {
    const { sections } = splitGuide(buildGuide(TITLES));

    expect(sections.map((s) => s.slug)).toEqual(HELP_SECTIONS.map((s) => s.slug));
    expect(sections.map((s) => s.title)).toEqual(TITLES);
  });

  test('各節の Markdown は自身の H2 見出しから始まり，次の節の内容を含まない', () => {
    const { sections } = splitGuide(buildGuide(TITLES));

    sections.forEach((section, i) => {
      expect(section.markdown.startsWith(`## ${section.title}`)).toBe(true);
      expect(section.markdown).toContain(`${section.title}の本文`);
      const next = sections[i + 1];
      if (next) expect(section.markdown).not.toContain(`## ${next.title}`);
    });
  });

  test('最初の H2 より前（H1 と要約）を intro として返し，節の内容は含まない', () => {
    const { intro } = splitGuide(buildGuide(TITLES, '# タイトル\n\n> 要約の文'));

    expect(intro).toBe('# タイトル\n\n> 要約の文');
  });

  test('H3 は節の区切りにしない', () => {
    const md = buildGuide(TITLES).replace(
      'はじめにの本文',
      'はじめにの本文\n\n### 小見出し\n\n小見出しの本文',
    );

    const { sections } = splitGuide(md);

    expect(sections[0].markdown).toContain('### 小見出し');
    expect(sections[0].markdown).toContain('小見出しの本文');
  });

  test('コードブロック内の「## 」は見出しとして扱わない（```）', () => {
    const md = buildGuide(TITLES).replace(
      '権限の本文',
      '権限の本文\n\n```md\n## これは見出しではない\n```\n\n続きの本文',
    );

    const { sections } = splitGuide(md);

    expect(sections).toHaveLength(HELP_SECTIONS.length);
    expect(sections[1].markdown).toContain('## これは見出しではない');
    expect(sections[1].markdown).toContain('続きの本文');
  });

  test('コードブロック内の「## 」は見出しとして扱わない（~~~）', () => {
    const md = buildGuide(TITLES).replace(
      '権限の本文',
      '権限の本文\n\n~~~\n## これも見出しではない\n~~~\n',
    );

    expect(() => splitGuide(md)).not.toThrow();
    expect(splitGuide(md).sections[1].markdown).toContain('## これも見出しではない');
  });

  test('H2 が 1 つ足りないと例外を投げる', () => {
    expect(() => splitGuide(buildGuide(TITLES.slice(0, -1)))).toThrow();
  });

  test('HELP_SECTIONS にない H2 が余分にあると例外を投げる', () => {
    expect(() => splitGuide(buildGuide([...TITLES, '追加の節']))).toThrow();
  });

  test('H2 の順番が HELP_SECTIONS と違うと例外を投げる', () => {
    const swapped = [TITLES[1], TITLES[0], ...TITLES.slice(2)];

    expect(() => splitGuide(buildGuide(swapped))).toThrow();
  });

  test('H2 の文字列が HELP_SECTIONS と違うと例外を投げる', () => {
    const renamed = TITLES.map((t, i) => (i === 3 ? `${t}（改）` : t));

    expect(() => splitGuide(buildGuide(renamed))).toThrow();
  });

  test('H2 が 1 つも無いと例外を投げる', () => {
    expect(() => splitGuide('# ガイド\n\n本文だけ\n')).toThrow();
  });

  test('例外のメッセージで HELP_SECTIONS との不一致だと分かる', () => {
    expect(() => splitGuide(buildGuide(TITLES.slice(0, -1)))).toThrow(/HELP_SECTIONS/);
  });

  test('コードブロック内に HELP_SECTIONS の見出しがあっても節として数えない（数がずれて例外）', () => {
    // 最後の節をコードブロックの中に入れると，実際の H2 は 1 つ足りない
    const titles = TITLES.slice(0, -1);
    const md = buildGuide(titles) + `\n\`\`\`\n## ${TITLES[TITLES.length - 1]}\n\`\`\`\n`;

    expect(() => splitGuide(md)).toThrow();
  });
});

describe('readSplitGuide（実際の guide.md）', () => {
  test('guide.md の H2 が HELP_SECTIONS と一致し，例外なく分割できる', async () => {
    const { sections } = await readSplitGuide();

    expect(sections.map((s) => s.title)).toEqual(TITLES);
  });

  test('intro は guide.md 冒頭の H1 から始まり，H2 を含まない', async () => {
    const { intro } = await readSplitGuide();

    expect(intro.startsWith('# KarutaMatcher 使い方ガイド')).toBe(true);
    expect(intro).not.toMatch(/^## /m);
  });

  test('各節は空でない本文を持つ', async () => {
    const { sections } = await readSplitGuide();

    for (const section of sections) {
      const body = section.markdown.replace(/^## .*$/m, '').trim();
      expect(body.length).toBeGreaterThan(0);
    }
  });

  test('intro と各節を合わせると guide.md の本文が欠けない（空白を除いて一致）', async () => {
    const guide = await readGuide();
    const { intro, sections } = await readSplitGuide();

    const strip = (s: string) => s.replace(/\s+/g, '');
    expect(strip([intro, ...sections.map((s) => s.markdown)].join(''))).toBe(strip(guide));
  });
});

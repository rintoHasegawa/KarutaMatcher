import { render, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { HELP_SECTIONS, LLMS_TXT_PATH } from '@/constants/help';
import { readSplitGuide } from '@/features/help/utils/split-guide';

import HelpPage, { metadata } from './page';

async function renderHelpPage() {
  render(await HelpPage());
}

describe('HelpPage（/help）', () => {
  test('ガイド本文の H1 が表示される', async () => {
    await renderHelpPage();

    expect(
      screen.getByRole('heading', { level: 1, name: 'KarutaMatcher 使い方ガイド' }),
    ).toBeInTheDocument();
  });

  test('AI に渡す用のテキスト（/llms.txt）へのリンクがある', async () => {
    await renderHelpPage();

    const link = screen.getByRole('link', { name: /AI に渡す用のテキスト/ });
    expect(link).toHaveAttribute('href', LLMS_TXT_PATH);
    expect(LLMS_TXT_PATH).toBe('/llms.txt');
  });

  test('トップページへ戻るリンクがある', async () => {
    await renderHelpPage();

    expect(screen.getByRole('link', { name: 'トップページへ戻る' })).toHaveAttribute('href', '/');
  });

  // Issue #195: /help は目次のページになり，節の本文（H2）は /help/<slug> の各ページに分かれる
  test('目次に 11 節へのリンクが HELP_SECTIONS の順に並ぶ', async () => {
    await renderHelpPage();

    const toc = screen.getByRole('navigation', { name: '使い方ガイドの目次' });
    const links = within(toc).getAllByRole('link');
    expect(links).toHaveLength(11);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(
      HELP_SECTIONS.map((s) => `/help/${s.slug}`),
    );
    links.forEach((link, i) => {
      expect(link).toHaveTextContent(HELP_SECTIONS[i].title);
    });
  });

  test('節の本文（節の H2 見出し）は目次のページに描画されない', async () => {
    await renderHelpPage();

    const headings = screen.queryAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    for (const section of HELP_SECTIONS) {
      expect(headings).not.toContain(section.title);
    }
  });

  test('guide.md 冒頭の要約（H1 直後の引用）が表示される', async () => {
    const { intro } = await readSplitGuide();
    const summary = intro
      .split('\n')
      .find((line) => line.startsWith('>'))!
      .replace(/^>\s*/, '')
      .trim();

    const { container } = render(await HelpPage());

    expect(summary.length).toBeGreaterThan(0);
    expect(container.querySelector('blockquote')?.textContent).toContain(
      summary.replace(/[*_`]/g, '').slice(0, 10),
    );
  });

  test('「← アプリへ戻る」はかるた会一覧（/organizations）を指す', async () => {
    await renderHelpPage();

    expect(screen.getByRole('link', { name: '← アプリへ戻る' })).toHaveAttribute(
      'href',
      '/organizations',
    );
  });

  test('ページタイトルが「使い方ガイド | KarutaMatcher」', () => {
    expect(metadata.title).toBe('使い方ガイド | KarutaMatcher');
  });
});

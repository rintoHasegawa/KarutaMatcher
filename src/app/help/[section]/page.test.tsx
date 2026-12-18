import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { HELP_SECTIONS } from '@/constants/help';

/**
 * 仕様（SPEC_02「認証不要な公開エンドポイント」/ Issue #195）:
 * /help/<slug> は HELP_SECTIONS の節ごとに静的生成し，存在しない節は 404．
 * 各ページは節の H2・本文・前後の節と目次へのリンク・アプリへ戻る導線を持つ
 */
const { notFoundMock } = vi.hoisted(() => ({
  notFoundMock: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  notFound: notFoundMock,
}));

import HelpSectionPage, { dynamicParams, generateMetadata, generateStaticParams } from './page';

function paramsOf(section: string) {
  return { params: Promise.resolve({ section }) };
}

async function renderSection(slug: string) {
  return render(await HelpSectionPage(paramsOf(slug)));
}

function getPager() {
  return screen.getByRole('navigation', { name: '前後の節' });
}

beforeEach(() => {
  notFoundMock.mockClear();
});

describe('静的生成の設定', () => {
  test('generateStaticParams は HELP_SECTIONS の 12 節を順に返す', () => {
    const params = generateStaticParams();

    expect(params).toHaveLength(12);
    expect(params).toEqual(HELP_SECTIONS.map((s) => ({ section: s.slug })));
  });

  test('dynamicParams は false（生成していない節は 404）', () => {
    expect(dynamicParams).toBe(false);
  });
});

describe('generateMetadata', () => {
  test.each(HELP_SECTIONS.map((s) => [s.slug, s.title]))(
    '%s のタイトルは「%s | 使い方ガイド | KarutaMatcher」',
    async (slug, title) => {
      const metadata = await generateMetadata(paramsOf(slug));

      expect(metadata.title).toBe(`${title} | 使い方ガイド | KarutaMatcher`);
    },
  );
});

describe('HelpSectionPage（/help/<slug>）', () => {
  test.each(HELP_SECTIONS.map((s) => [s.slug, s.title]))(
    '%s では節の見出し「%s」が H2 で表示される',
    async (slug, title) => {
      await renderSection(slug);

      expect(screen.getByRole('heading', { level: 2, name: title })).toBeInTheDocument();
    },
  );

  test('他の節の見出しは表示されない', async () => {
    await renderSection('players');

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['選手管理']);
  });

  test('節の本文が表示される（H2 の後に内容がある）', async () => {
    const { container } = await renderSection('getting-started');

    const heading = screen.getByRole('heading', { level: 2, name: 'はじめに' });
    expect(heading.nextElementSibling).not.toBeNull();
    expect(container.textContent!.length).toBeGreaterThan(heading.textContent!.length + 50);
  });

  test('中間の節には前の節・目次・次の節へのリンクがある', async () => {
    const index = HELP_SECTIONS.findIndex((s) => s.slug === 'members');
    await renderSection('members');

    const pager = within(getPager());
    const prev = HELP_SECTIONS[index - 1];
    const next = HELP_SECTIONS[index + 1];
    expect(pager.getByRole('link', { name: new RegExp(`^← 前: ${prev.title}`) })).toHaveAttribute(
      'href',
      `/help/${prev.slug}`,
    );
    expect(pager.getByRole('link', { name: '目次へ' })).toHaveAttribute('href', '/help');
    expect(pager.getByRole('link', { name: new RegExp(`^次: ${next.title}`) })).toHaveAttribute(
      'href',
      `/help/${next.slug}`,
    );
    expect(pager.getAllByRole('link')).toHaveLength(3);
  });

  test('先頭の節には前の節へのリンクが無い', async () => {
    const first = HELP_SECTIONS[0];
    await renderSection(first.slug);

    const pager = within(getPager());
    expect(pager.queryByRole('link', { name: /^← 前:/ })).toBeNull();
    expect(pager.getByRole('link', { name: '目次へ' })).toHaveAttribute('href', '/help');
    expect(pager.getByRole('link', { name: /^次:/ })).toHaveAttribute(
      'href',
      `/help/${HELP_SECTIONS[1].slug}`,
    );
  });

  test('最後の節には次の節へのリンクが無い', async () => {
    const last = HELP_SECTIONS[HELP_SECTIONS.length - 1];
    await renderSection(last.slug);

    const pager = within(getPager());
    expect(pager.queryByRole('link', { name: /^次:/ })).toBeNull();
    expect(pager.getByRole('link', { name: '目次へ' })).toHaveAttribute('href', '/help');
    expect(pager.getByRole('link', { name: /^← 前:/ })).toHaveAttribute(
      'href',
      `/help/${HELP_SECTIONS[HELP_SECTIONS.length - 2].slug}`,
    );
  });

  test('「← アプリへ戻る」はかるた会一覧（/organizations）を指す', async () => {
    await renderSection('faq');

    expect(screen.getByRole('link', { name: '← アプリへ戻る' })).toHaveAttribute(
      'href',
      '/organizations',
    );
  });

  test.each(['nope', 'FAQ', 'faq/x', ''])('存在しない節 %j は notFound になる', async (slug) => {
    await expect(HelpSectionPage(paramsOf(slug))).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFoundMock).toHaveBeenCalled();
  });
});

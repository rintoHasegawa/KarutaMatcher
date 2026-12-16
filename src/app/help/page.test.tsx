import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { LLMS_TXT_PATH } from '@/constants/help';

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

    expect(screen.getByRole('link', { name: 'トップページへ戻る' })).toHaveAttribute(
      'href',
      '/',
    );
  });

  test('ガイドの節見出し（h2）が描画される', async () => {
    await renderHelpPage();

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toContain('はじめに');
    expect(headings).toContain('よくある質問');
  });

  test('ページタイトルが「使い方ガイド | KarutaMatcher」', () => {
    expect(metadata.title).toBe('使い方ガイド | KarutaMatcher');
  });
});

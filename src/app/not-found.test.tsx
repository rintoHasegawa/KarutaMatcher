import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import NotFound, { metadata } from './not-found';

/**
 * ページが見つからないときの画面（Issue #387）．
 * 仕様（SPEC_01「ページが見つからないときの画面」）: 「ページが見つかりません」と，URL の間違いか削除の可能性がある旨を出し，
 * 「かるた会一覧へ」（/organizations）と「トップページへ」（/）のリンクを置く．
 */
describe('NotFound（ページが見つからないときの画面）', () => {
  test('「ページが見つかりません」の見出しが表示される', () => {
    render(<NotFound />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'ページが見つかりません' }),
    ).toBeInTheDocument();
  });

  test('URL の間違いか削除の可能性がある旨が表示される', () => {
    render(<NotFound />);

    expect(screen.getByText(/URL が間違っている.*削除された可能性/)).toBeInTheDocument();
  });

  test.each([
    ['かるた会一覧へ', '/organizations'],
    ['トップページへ', '/'],
  ])('「%s」リンクが %s を指して表示される', (name, href) => {
    render(<NotFound />);

    expect(screen.getByRole('link', { name })).toHaveAttribute('href', href);
  });

  test('Next.js の英語の標準文言は出ない', () => {
    const { container } = render(<NotFound />);

    expect(container).not.toHaveTextContent(/could not be found|not found|404/i);
  });

  test('ページのタイトルも日本語になっている', () => {
    expect(metadata.title).toBe('ページが見つかりません | KarutaMatcher');
  });
});

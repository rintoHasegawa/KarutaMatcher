import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import Home from './page';

/**
 * トップページ（/）．
 * 仕様（Issue #242）: 認証は Google ログインのみで，新規登録もログイン画面から行うため，
 * トップページには「ログイン」ボタン（/login へのリンク）だけを表示し，「新規登録」ボタンは表示しない．
 */
describe('Home（トップページ）', () => {
  test('アプリ名の見出しが表示される', () => {
    render(<Home />);

    expect(screen.getByRole('heading', { level: 1, name: 'KarutaMatcher' })).toBeInTheDocument();
  });

  test('「ログイン」リンクが /login を指して表示される', () => {
    render(<Home />);

    expect(screen.getByRole('link', { name: 'ログイン' })).toHaveAttribute('href', '/login');
  });

  test('「新規登録」リンクは表示されない', () => {
    render(<Home />);

    expect(screen.queryByRole('link', { name: '新規登録' })).not.toBeInTheDocument();
    expect(screen.queryByText('新規登録')).not.toBeInTheDocument();
  });

  test('/signup へのリンクは無い', () => {
    const { container } = render(<Home />);

    expect(container.querySelector('a[href="/signup"]')).toBeNull();
    expect(container.querySelector('a[href^="/signup"]')).toBeNull();
  });

  test('リンクは「ログイン」の 1 つだけ', () => {
    render(<Home />);

    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent('ログイン');
  });
});

import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { PRIVACY_CONTACT_EMAIL } from '@/constants/privacy';

import PrivacyPolicyPage, { metadata } from './page';

describe('PrivacyPolicyPage', () => {
  test('h1 に「プライバシーポリシー」が表示される', () => {
    render(<PrivacyPolicyPage />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'プライバシーポリシー' }),
    ).toBeInTheDocument();
  });

  test('8 つの節見出しが順に表示される', () => {
    render(<PrivacyPolicyPage />);

    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent ?? '');
    const expected = [
      /^1\. 取得する情報/,
      /^2\. 利用目的/,
      /^3\. Cookie などの利用/,
      /^4\. 第三者への提供/,
      /^5\. 外部サービスへの委託/,
      /^6\. データの削除・開示の求め/,
      /^7\. 問い合わせ先/,
      /^8\. 改定/,
    ];
    expect(headings).toHaveLength(expected.length);
    expected.forEach((pattern, i) => expect(headings[i]).toMatch(pattern));
  });

  test('運営者は KarutaMatcher として記載される', () => {
    render(<PrivacyPolicyPage />);

    expect(document.body.textContent).toContain('運営者である KarutaMatcher');
  });

  test('問い合わせ先として mailto リンクが表示される', () => {
    render(<PrivacyPolicyPage />);

    const link = screen.getByRole('link', { name: PRIVACY_CONTACT_EMAIL });
    expect(link).toHaveAttribute('href', `mailto:${PRIVACY_CONTACT_EMAIL}`);
  });

  test('制定日 2026年12月15日 が表示される', () => {
    render(<PrivacyPolicyPage />);

    expect(screen.getByText(/制定日.*2026年12月15日/)).toBeInTheDocument();
  });

  test('トップページへ戻るリンクがある', () => {
    render(<PrivacyPolicyPage />);

    expect(screen.getByRole('link', { name: 'トップページへ戻る' })).toHaveAttribute(
      'href',
      '/',
    );
  });

  test('冒頭段落の読点の後に余分な空白が入らない（回帰）', () => {
    render(<PrivacyPolicyPage />);

    const intro = screen.getByText(/本サービスの運営者/);
    const text = intro.textContent ?? '';
    expect(text).toContain('KarutaMatcher（以下「本サービス」）は、競技かるた');
    expect(text).not.toMatch(/、\s/);
    expect(text).not.toMatch(/。\s/);
  });

  test('ページタイトルが「プライバシーポリシー | KarutaMatcher」', () => {
    expect(metadata.title).toBe('プライバシーポリシー | KarutaMatcher');
  });
});

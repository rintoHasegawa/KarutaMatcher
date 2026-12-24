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

  test('9 つの節見出しが順に表示される（6 節に AI サービスとの連携（MCP）を追加）', () => {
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
      /^6\. AI サービスとの連携（MCP）/,
      /^7\. データの削除・開示の求め/,
      /^8\. 問い合わせ先/,
      /^9\. 改定/,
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

  test('改定日 2026年12月24日 が表示される（AI サービスからの書き込みを追記した日）', () => {
    render(<PrivacyPolicyPage />);

    expect(screen.getByText(/改定日.*2026年12月24日/)).toBeInTheDocument();
  });

  test('1 節で，対戦の組み合わせを決めている途中の状態を会ごとに保存し，メンバーで共有することを示す', () => {
    render(<PrivacyPolicyPage />);

    const heading = screen.getByRole('heading', { level: 2, name: /^1\. 取得する情報/ });
    expect(heading.parentElement!.textContent).toMatch(/決めている途中の状態.*かるた会のメンバーで共有/);
  });

  test('1 節で，メンバーと選手の対応を持つことと，他のメンバーに表示する名前を示す', () => {
    render(<PrivacyPolicyPage />);

    const heading = screen.getByRole('heading', { level: 2, name: /^1\. 取得する情報/ });
    const text = heading.parentElement!.textContent ?? '';
    expect(text).toMatch(/メンバーがどの選手にあたるか/);
    expect(text).toMatch(/メールアドレスの「@」より前の部分を表示します/);
    expect(text).toMatch(/Google アカウントの名前は表示しません/);
  });

  test('6 節で，最初は読み取りだけで，「AI 連携」画面から解除できることを示す', () => {
    render(<PrivacyPolicyPage />);

    const heading = screen.getByRole('heading', { level: 2, name: /^6\. AI サービスとの連携（MCP）/ });
    const section = heading.parentElement!;
    const text = section.textContent ?? '';
    expect(text).toMatch(/最初はデータの読み取りだけ/);
    expect(text).toMatch(/「AI 連携」画面/);
    expect(text).toMatch(/解除/);
  });

  test('6 節で，書き込みは AI サービスごとに許可した場合だけで，範囲・削除できないこと・変更ログに残ることを示す', () => {
    render(<PrivacyPolicyPage />);

    const heading = screen.getByRole('heading', { level: 2, name: /^6\. AI サービスとの連携（MCP）/ });
    const text = heading.parentElement!.textContent ?? '';
    expect(text).toMatch(/AI サービスごとに書き込みを許可した場合に限り/);
    expect(text).toMatch(/編集の権限があるかるた会で、対戦結果の記録と選手の登録・編集/);
    expect(text).toMatch(/削除することはできません/);
    expect(text).toMatch(/許可した利用者の操作として変更ログに記録/);
    // 変更前の説明（書き込みは一切できない）を残さない
    expect(text).not.toMatch(/提供は読み取りだけ/);
  });

  test('6 節で，決めている途中の状態も提供すること・下書きは人が確定すること・変更ログに残らないことを示す', () => {
    render(<PrivacyPolicyPage />);

    const heading = screen.getByRole('heading', { level: 2, name: /^6\. AI サービスとの連携（MCP）/ });
    const text = heading.parentElement!.textContent ?? '';
    expect(text).toMatch(/AI サービスに提供するのは.*対戦の組み合わせを決めている途中の状態/);
    expect(text).toMatch(/対戦の組み合わせの下書きの作成ができます（対戦としての確定・保存は、利用者が画面で行います）/);
    expect(text).toMatch(/組み合わせの下書きは途中の状態のため変更ログには記録されず、最後に変更したユーザーと日時だけが残ります/);
  });

  test('4. 第三者への提供 から 6 節の AI サービスへの提供を参照する', () => {
    render(<PrivacyPolicyPage />);

    const heading = screen.getByRole('heading', { level: 2, name: /^4\. 第三者への提供/ });
    expect(heading.parentElement!.textContent).toMatch(/AI サービス/);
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

import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { OAUTH_SCOPE_DESCRIPTIONS } from '@/constants/mcp';

import { OAuthConsentMessage, OAuthConsentView } from './OAuthConsentView';

/**
 * 仕様（TECH_01「同意画面」「安全対策」プライバシー）:
 * - クライアント名・戻り先（redirect URI）・要求スコープを必ず表示する
 * - AI に渡る範囲（自分の権限で見られる範囲・読み取りのみ・外部サービスに送られること）を平易な日本語で示す
 * - 許可・拒否は POST で送る
 * - クライアントの URL はクライアント自身の申告なのでリンクにしない
 */

const props = {
  authorizationId: 'auth_ID-123',
  clientName: 'Claude',
  clientUri: 'https://claude.ai',
  redirectUri: 'https://claude.ai/api/mcp/auth_callback',
  scope: 'openid email unknown_scope',
  userEmail: 'user@example.com',
};

describe('OAuthConsentView', () => {
  test('クライアント名・Web サイト・戻り先・ログイン中のアカウントを表示する', () => {
    render(<OAuthConsentView {...props} />);

    expect(screen.getByText('Claude')).toBeInTheDocument();
    expect(screen.getByText('https://claude.ai')).toBeInTheDocument();
    expect(screen.getByText(props.redirectUri)).toBeInTheDocument();
    expect(screen.getByText('user@example.com')).toBeInTheDocument();
  });

  test('クライアントの URL・戻り先はリンクにしない', () => {
    render(<OAuthConsentView {...props} />);

    const hrefs = screen.queryAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).not.toContain('https://claude.ai');
    expect(hrefs).not.toContain(props.redirectUri);
  });

  test('要求スコープを日本語の説明で表示し，知らないスコープは名前のまま出す', () => {
    render(<OAuthConsentView {...props} />);

    expect(screen.getByText(OAUTH_SCOPE_DESCRIPTIONS.openid)).toBeInTheDocument();
    expect(screen.getByText(OAUTH_SCOPE_DESCRIPTIONS.email)).toBeInTheDocument();
    expect(screen.getByText('unknown_scope')).toBeInTheDocument();
  });

  test('スコープが空なら「なし」', () => {
    render(<OAuthConsentView {...props} scope="" />);
    expect(screen.getByText('なし')).toBeInTheDocument();
  });

  test('クライアント名が空なら「（名前なし）」，URL が空なら Web サイトの欄を出さない', () => {
    render(<OAuthConsentView {...props} clientName="" clientUri="" />);

    expect(screen.getByText('（名前なし）')).toBeInTheDocument();
    expect(screen.queryByText(/クライアントの Web サイト/)).not.toBeInTheDocument();
  });

  test('クライアント名に HTML があっても文字として表示する', () => {
    render(<OAuthConsentView {...props} clientName={'<img src=x onerror=alert(1)>'} />);

    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });

  test('AI に渡る範囲（読み取りのみ・外部サービスへの送信）を示す', () => {
    render(<OAuthConsentView {...props} />);

    const text = document.body.textContent ?? '';
    expect(text).toContain('AI が読み取れる範囲');
    expect(text).toContain('あなたの権限で見られるデータ');
    expect(text).toMatch(/「対戦決定」で決めている途中の組み合わせ・参加者・対戦希望/);
    expect(text).toMatch(/読み取るだけで、登録・変更・削除はできません/);
    expect(text).toContain('外部のサービスに送られます');
    expect(screen.getByRole('link', { name: 'プライバシーポリシー' })).toHaveAttribute('href', '/privacy');
  });

  test('後から「AI 連携」画面で書き込みを許可できることと，その範囲を示す', () => {
    render(<OAuthConsentView {...props} />);

    const item = screen.getByText(/読み取るだけで/);
    expect(item).toHaveTextContent(/つないだ直後の AI は/);
    expect(item).toHaveTextContent(/後から「AI 連携」画面で許可すると、対戦結果の記録と選手の登録・編集、対戦の組み合わせの下書きの作成/);
    expect(item).toHaveTextContent(/対戦の確定・保存は人が画面で行います/);
  });

  // TECH_01「AI 連携の管理画面（/ai-connections）」: 許可した AI は「AI 連携」画面から解除できる
  test('許可した AI を「AI 連携」画面（/ai-connections）から解除できることを示すリンクがある', () => {
    render(<OAuthConsentView {...props} />);

    expect(screen.getByRole('link', { name: /AI 連携/ })).toHaveAttribute('href', '/ai-connections');
    expect(screen.getByText(/いつでも/).textContent).toMatch(/解除できます/);
  });

  test('許可・拒否は authorization_id 付きで /oauth/consent/decision に POST する', () => {
    render(<OAuthConsentView {...props} />);

    const approve = screen.getByRole('button', { name: '許可する' });
    const deny = screen.getByRole('button', { name: '拒否する' });
    const form = approve.closest('form')!;

    expect(form.getAttribute('method')?.toLowerCase()).toBe('post');
    expect(form.getAttribute('action')).toBe('/oauth/consent/decision');
    expect(approve).toHaveAttribute('name', 'decision');
    expect(approve).toHaveAttribute('value', 'approve');
    expect(deny).toHaveAttribute('value', 'deny');
    expect(deny.closest('form')).toBe(form);
    const hidden = form.querySelector('input[name="authorization_id"]') as HTMLInputElement;
    expect(hidden.value).toBe('auth_ID-123');
    expect(hidden.type).toBe('hidden');
  });
});

describe('OAuthConsentMessage', () => {
  test('メッセージを表示し，許可・拒否のボタンは出さない', () => {
    render(<OAuthConsentMessage message="認可リクエストが正しくありません" />);

    expect(screen.getByText('認可リクエストが正しくありません')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

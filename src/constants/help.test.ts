// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { HELP_PATH, HELP_SECTIONS, helpSectionPath, isHelpSectionPath } from './help';

/**
 * 仕様（SPEC_02「認証不要な公開エンドポイント」/ Issue #195）:
 * 節の slug と見出しの対応は HELP_SECTIONS で 1 か所に定義する．
 * 節のページは HELP_SECTIONS にある節のパスとの完全一致（isHelpSectionPath）で公開判定し，
 * 任意の /help/* は公開しない
 */
const EXPECTED_SLUGS = [
  'getting-started',
  'roles',
  'login',
  'members',
  'players',
  'settings',
  'attendance',
  'match-decision',
  'history',
  'statistics',
  'change-history',
  'faq',
];

describe('HELP_SECTIONS', () => {
  test('12 節（Issue #195 の 10 節＋変更履歴＋出欠（Issue #208））が順に並ぶ', () => {
    expect(HELP_SECTIONS.map((s) => s.slug)).toEqual(EXPECTED_SLUGS);
  });

  test('slug と title はどちらも重複しない', () => {
    expect(new Set(HELP_SECTIONS.map((s) => s.slug)).size).toBe(HELP_SECTIONS.length);
    expect(new Set(HELP_SECTIONS.map((s) => s.title)).size).toBe(HELP_SECTIONS.length);
  });

  test('slug は URL にそのまま使える小文字英数字とハイフンだけ', () => {
    for (const { slug } of HELP_SECTIONS) {
      expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });
});

describe('helpSectionPath', () => {
  test('/help/<slug> を返す', () => {
    expect(HELP_PATH).toBe('/help');
    expect(helpSectionPath('faq')).toBe('/help/faq');
    expect(helpSectionPath('getting-started')).toBe('/help/getting-started');
  });
});

describe('isHelpSectionPath', () => {
  test.each(EXPECTED_SLUGS.map((slug) => `/help/${slug}`))('実在する節 %s は true', (path) => {
    expect(isHelpSectionPath(path)).toBe(true);
  });

  test.each([
    '/help',
    '/help/',
    '/help/nope',
    '/help/faq/x',
    '/help/faq/',
    '/help/FAQ',
    '/help/faq?x=1',
    '/helpfaq',
    '/help//faq',
    '/x/help/faq',
    'help/faq',
    '/help/はじめに',
    '',
  ])('実在する節との完全一致でない %j は false', (path) => {
    expect(isHelpSectionPath(path)).toBe(false);
  });
});

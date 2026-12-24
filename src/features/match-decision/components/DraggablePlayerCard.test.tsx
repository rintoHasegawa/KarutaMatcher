import { render, screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';

import type { MatchPlayer, MatchPreference } from '../utils/types';

import { DraggablePlayerCard } from './DraggablePlayerCard';

const player: MatchPlayer = { id: 'p1', name: '山田太郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true };

// 1 文字の印は互いに違う（色だけに頼らず見分けるため）
const BADGE_LABELS: Record<MatchPreference, string> = {
  coached: '被',
  stronger: '強',
  even: '同',
  weaker: '弱',
  coach: '指',
  rest: '休',
};

function setup(overrides: Partial<React.ComponentProps<typeof DraggablePlayerCard>> = {}) {
  render(
    <DraggablePlayerCard
      player={player}
      pairIndex={0}
      position="player1"
      isSelected={false}
      isSwapTarget={false}
      onClick={vi.fn()}
      onSwap={vi.fn()}
      {...overrides}
    />,
  );
  return screen.getByText('山田太郎');
}

/** 要素とその祖先のうち，半透明にするクラスの一覧（祖先の半透明も印の色を薄くするため） */
function translucentClasses(element: HTMLElement): string[] {
  const found: string[] = [];
  for (let el: HTMLElement | null = element; el; el = el.parentElement) {
    found.push(...[...el.classList].filter((c) => /^opacity-(?!100$)|^(?:bg|text)-.+\/./.test(c)));
  }
  return found;
}

describe('DraggablePlayerCard の対戦希望の印', () => {
  test.each(Object.entries(BADGE_LABELS) as [MatchPreference, string][])(
    '希望が %s の選手のカードに「%s」だけを出す',
    (preference, label) => {
      const card = setup({ preference });

      expect(card).toHaveTextContent(new RegExp(`^山田太郎${label}$`));
    },
  );

  test('希望なしの選手のカードには印を出さない', () => {
    expect(setup()).toHaveTextContent(/^山田太郎$/);
  });

  test.each([
    ['操作できるカード', false],
    ['固定中などで操作できないカード', true],
  ])('%sの印は半透明にしない', (_, disabled) => {
    const card = setup({ preference: 'rest', disabled });

    expect(translucentClasses(within(card).getByText('休'))).toEqual([]);
  });
});

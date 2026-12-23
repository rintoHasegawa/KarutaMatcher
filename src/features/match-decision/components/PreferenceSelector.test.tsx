import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { PreferenceMenu } from './PreferenceSelector';

type Props = React.ComponentProps<typeof PreferenceMenu>;

function setup(props: Partial<Props> = {}) {
  render(
    <PreferenceMenu
      playerId="p1"
      currentPreference={undefined}
      onSetPreference={vi.fn()}
      onRemoveParticipant={vi.fn()}
      {...props}
    >
      <span>選手</span>
    </PreferenceMenu>,
  );
}

const openAt = (clientX: number, clientY: number) => fireEvent.contextMenu(screen.getByText('選手'), { clientX, clientY });
const removeItem = () => screen.queryByRole('button', { name: '参加から外す' });

describe('PreferenceMenu の項目', () => {
  test('希望と「参加から外す」を出し，押すと選手 ID を渡して閉じる', async () => {
    const onRemoveParticipant = vi.fn();
    const onSetPreference = vi.fn();
    setup({ onRemoveParticipant, onSetPreference });
    openAt(10, 10);
    expect(screen.getByRole('button', { name: '希望なし' })).toBeInTheDocument();

    await userEvent.click(removeItem()!);
    expect(onRemoveParticipant.mock.calls).toEqual([['p1']]);
    expect(onSetPreference).not.toHaveBeenCalled();
    expect(removeItem()).not.toBeInTheDocument();
  });

  test('onSetPreference が無ければ希望の項目を，onRemoveParticipant が無ければ「参加から外す」を出さない', () => {
    setup({ onSetPreference: undefined });
    openAt(10, 10);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['参加から外す']);
  });

  test('onRemoveParticipant が無ければ「参加から外す」を出さない', () => {
    setup({ onRemoveParticipant: undefined });
    openAt(10, 10);
    expect(screen.getByRole('button', { name: '希望なし' })).toBeInTheDocument();
    expect(removeItem()).not.toBeInTheDocument();
  });

  test('長押しで開く．途中で指を動かしたら開かない', () => {
    vi.useFakeTimers();
    try {
      setup();
      const target = screen.getByText('選手');
      const touches = [{ clientX: 10, clientY: 10 }];
      fireEvent.touchStart(target, { touches });
      fireEvent.touchMove(target, { touches });
      act(() => void vi.advanceTimersByTime(1000));
      expect(removeItem()).not.toBeInTheDocument();

      fireEvent.touchStart(target, { touches });
      act(() => void vi.advanceTimersByTime(1000));
      expect(removeItem()).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

// jsdom はレイアウトを持たないため，画面を 400x600，メニューを 150x250 とする
describe('PreferenceMenu の位置', () => {
  beforeEach(() => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(400);
    vi.stubGlobal('innerHeight', 600);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(150);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(250);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test.each([
    ['収まるときは押した位置', 100, 200, '100px', '200px'],
    ['ちょうど収まる位置ではずらさない', 250, 350, '250px', '350px'],
    ['右端の近くでは左へずらす', 390, 200, '250px', '200px'],
    ['下端の近くでは上へずらす', 100, 590, '100px', '350px'],
    ['右下の角では両方ずらす', 399, 599, '250px', '350px'],
  ])('%s', (_label, x, y, left, top) => {
    setup();
    openAt(x, y);
    expect(removeItem()!.parentElement).toHaveStyle({ left, top });
  });

  test('画面よりメニューが大きくても，左上にはみ出さない', () => {
    vi.stubGlobal('innerHeight', 200);
    setup();
    openAt(100, 150);
    expect(removeItem()!.parentElement).toHaveStyle({ left: '100px', top: '0px' });
  });

  test('開き直したら，新しい位置で補正する', () => {
    setup();
    openAt(390, 590);
    openAt(20, 30);
    expect(removeItem()!.parentElement).toHaveStyle({ left: '20px', top: '30px' });
  });
});

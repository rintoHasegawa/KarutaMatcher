import { act } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { localToday } from '@/utils/local-date';

import { useLocalToday } from './use-local-today';

// 仕様（Issue #224）: 「今日」はブラウザでだけ決める．サーバー描画（SSR）とハイドレーション時は
// 未確定（null）で，日付を描画しない（サーバー（UTC）の日付とブラウザの日付が食い違わない）
function TodayProbe() {
  const today = useLocalToday();
  return <span data-testid="today">{today ?? '未確定'}</span>;
}

describe('useLocalToday（サーバー描画・ハイドレーション）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  test('サーバー描画では null（日付を描画しない）', () => {
    const html = renderToString(<TodayProbe />);

    expect(html).toContain('未確定');
    expect(html).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  test('サーバー描画の HTML をハイドレーションしても不一致にならず，その後ブラウザの今日になる', async () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<TodayProbe />);
    document.body.appendChild(container);
    const onRecoverableError = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const root = await act(async () =>
      hydrateRoot(container, <TodayProbe />, { onRecoverableError }),
    );

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(container.textContent).toBe(localToday());

    act(() => root.unmount());
  });
});

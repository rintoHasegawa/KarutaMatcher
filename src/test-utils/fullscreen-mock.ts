import { vi } from 'vitest';

/**
 * jsdom に無い Fullscreen API の代わりを入れる．ブラウザと同じく，全画面の要素を持ち，変わるたびに
 * fullscreenchange を届ける
 * @returns 呼び出しの記録と，ブラウザの操作による変化（change）・元に戻す操作（restore）
 */
export function installFullscreenMock() {
  let element: Element | null = null;
  let enabled: boolean | undefined = true;

  const change = (next: Element | null) => {
    element = next;
    document.dispatchEvent(new Event('fullscreenchange'));
  };
  const request = vi.fn(async function (this: Element) {
    change(this);
  });
  const exit = vi.fn(async () => change(null));

  Object.defineProperties(document, {
    fullscreenEnabled: { configurable: true, get: () => enabled },
    fullscreenElement: { configurable: true, get: () => element },
    exitFullscreen: { configurable: true, value: exit },
  });
  Object.defineProperty(Element.prototype, 'requestFullscreen', { configurable: true, value: request });

  return {
    request,
    exit,
    change,
    setEnabled: (next: boolean | undefined) => {
      enabled = next;
    },
    restore: () => {
      for (const key of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen']) Reflect.deleteProperty(document, key);
      Reflect.deleteProperty(Element.prototype, 'requestFullscreen');
    },
  };
}

export type FullscreenMock = ReturnType<typeof installFullscreenMock>;

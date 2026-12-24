import '@testing-library/jest-dom/vitest';
import { beforeEach, vi } from 'vitest';

import { getActiveOrgHeader, setActiveOrgHeader } from './active-org';

// getSession は next/headers の headers() から x-org-id（アクティブ org）を読む。
// テスト実行はリクエストスコープ外のため、headers() をモックし、
// active-org モジュールが保持する値を x-org-id として返す。
vi.mock('next/headers', () => ({
  headers: async () => {
    const orgId = getActiveOrgHeader();
    return new Headers(orgId ? { 'x-org-id': orgId } : {});
  },
}));

// テスト間で x-org-id の状態が漏れないようにリセットする。
beforeEach(() => {
  setActiveOrgHeader(null);
});

// jsdom は HTMLDialogElement の showModal/close をサポートしていないためモック。
// DB 統合テスト等の `environment: 'node'` なファイルでは DOM が存在しないため存在チェックする。
if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal = HTMLDialogElement.prototype.showModal || function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = HTMLDialogElement.prototype.close || function (this: HTMLDialogElement) { this.removeAttribute('open'); };
}

// findBy*・waitFor の待ちの上限を延ばす（既定は 1 秒．Issue #372）。
// 負荷が高いと，通常は数十 ms の画面の更新に 1〜4 秒かかることがあり，既定では正しい動きでも打ち切られる。
// 条件を満たした時点で待ちは終わるので，成功するテストは遅くならない。vitest.config.ts の testTimeout より短くすること。
if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/react');
  configure({ asyncUtilTimeout: 5000 });
}

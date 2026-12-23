// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

// スモーク 05 の「対戦履歴を選手名で絞り込む」チェックの待ち方を静的に検査する（Issue #231）．
// シナリオ自体はアプリと staging が要るので単体テストでは動かせない．
// run.mjs の --all は smoke/ 配下の *.mjs を全てシナリオとして流すため，このテストは smoke/ の外に置く．
// 検索するとアプリは選手・対戦・休みを取り直し，その間「読み込み中...」を出す．
// 取り直し前の表をつかまないよう，/api/matches の応答と「読み込み中...」の非表示を待ってから表を調べることを固定する．

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..', '..');
const SCENARIO = readFileSync(path.join(HERE, 'smoke', '05-screens-roles.mjs'), 'utf8');
const HISTORY_PAGE = readFileSync(path.join(ROOT, 'src', 'app', '(dashboard)', 'o', '[orgId]', 'history', 'page.tsx'), 'utf8');

const CHECK_TITLE = 'モバイル幅(390px・320px)で対戦履歴を選手名で絞り込んでも表がはみ出さない';
const LOADING_TEXT = '読み込み中...';

/** 対象のチェック（check(...) の呼び出し）の本文．次の check の呼び出しか末尾までを切り出す */
function extractCheck() {
  const start = SCENARIO.indexOf(`'${CHECK_TITLE}'`);
  if (start < 0) return null;
  const next = SCENARIO.indexOf('await check(', start);
  return SCENARIO.slice(start, next < 0 ? undefined : next);
}

const block = extractCheck();

/** 「検索」ボタンのクリックの位置 */
function searchClickIndex() {
  const m = /getByRole\(\s*'button',\s*\{\s*name:\s*'検索'[^}]*\}\s*\)\s*\.click\(\)/.exec(block);
  return m ? m.index : -1;
}

/** waitForResponse の呼び出し（代入先の変数名・判定関数のソース・位置） */
function findWaitForResponse() {
  const m = /const\s+(\w+)\s*=\s*page\.waitForResponse\(\s*(\([^)]*\)\s*=>[\s\S]*?),\s*\{\s*timeout/.exec(block);
  if (!m) return null;
  return { name: m[1], predicateSource: m[2], index: m.index };
}

/** Playwright の Response の代わり（url() と request().method() だけ持つ） */
function fakeResponse(url, method = 'GET') {
  return { url: () => url, request: () => ({ method: () => method }) };
}

describe('スモーク 05: 対戦履歴の絞り込みの待ち方（Issue #231）', () => {
  test('対象のチェックがシナリオにある', () => {
    expect(block).not.toBeNull();
  });

  test('/api/matches の応答の待ち受けを「検索」のクリックより前に仕込む', () => {
    const wait = findWaitForResponse();
    const click = searchClickIndex();
    expect(wait).not.toBeNull();
    expect(click).toBeGreaterThanOrEqual(0);
    expect(wait.index).toBeLessThan(click);
  });

  test('クリックの後に応答を待つ', () => {
    const wait = findWaitForResponse();
    const click = searchClickIndex();
    const awaited = block.indexOf(`await ${wait.name};`, click);
    expect(awaited).toBeGreaterThan(click);
  });

  describe('応答の判定は /api/matches の GET だけを拾う', () => {
    const wait = findWaitForResponse();
    // 判定関数はシナリオのソースから取り出して実際に評価する
    const predicate = wait ? new Function(`return (${wait.predicateSource});`)() : () => false;
    const origin = 'https://staging--karuta-matcher.netlify.app';

    test.each([
      [`${origin}/api/matches`, 'GET'],
      [`${origin}/api/matches?orgId=o1&playerName=%E5%B1%B1%E7%94%B0`, 'GET'],
      ['http://localhost:3000/api/matches?from=2026-12-01', 'GET'],
    ])('拾う: %s %s', (url, method) => {
      expect(predicate(fakeResponse(url, method))).toBe(true);
    });

    test.each([
      [`${origin}/api/matches/lock`, 'GET'],
      [`${origin}/api/matches/next-match-no?orgId=o1`, 'GET'],
      [`${origin}/api/matches/abc-123`, 'GET'],
      [`${origin}/api/matches/shift`, 'GET'],
      [`${origin}/api/match-rests?orgId=o1`, 'GET'],
      [`${origin}/api/players?orgId=o1`, 'GET'],
      [`${origin}/api/matches`, 'POST'],
      [`${origin}/api/matches`, 'PATCH'],
      [`${origin}/o/o1/history?q=/api/matches`, 'GET'],
    ])('拾わない: %s %s', (url, method) => {
      expect(predicate(fakeResponse(url, method))).toBe(false);
    });
  });

  test('応答の後に「読み込み中...」が消えるのを待ち，その後に表の行を調べる', () => {
    const wait = findWaitForResponse();
    const click = searchClickIndex();
    const awaited = block.indexOf(`await ${wait.name};`, click);
    const loadingHidden = /getByText\(\s*'読み込み中\.\.\.',\s*\{\s*exact:\s*true\s*\}\s*\)\s*\.waitFor\(\s*\{\s*state:\s*'hidden'/.exec(
      block.slice(click),
    );
    expect(loadingHidden).not.toBeNull();
    const loadingIndex = click + loadingHidden.index;
    const rowIndex = block.indexOf("locator('tbody tr')", click);
    expect(rowIndex).toBeGreaterThan(click);
    expect(loadingIndex).toBeGreaterThan(awaited);
    expect(loadingIndex).toBeLessThan(rowIndex);
  });

  test('待つ文言「読み込み中...」は対戦履歴の画面の表示と一致する', () => {
    expect(block).toContain(`'${LOADING_TEXT}'`);
    expect(HISTORY_PAGE).toContain(`>${LOADING_TEXT}</`);
  });
});

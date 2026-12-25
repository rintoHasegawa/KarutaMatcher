import { describe, expect, test } from 'vitest';

import { PAIRING_DISPLAY_LAYOUTS } from '@/constants/pairing-display';

import { choosePairingDisplayLayout } from './pairing-display-layout';
import type { PairingBlock, PairingSheet } from './pairing-text';

const block = (count: number, title: string | null = null): PairingBlock => ({
  key: `${title}-${count}`,
  title,
  pairs: Array.from({ length: count }, (_, i) => ({ key: String(i), name1: `左${i}`, name2: `右${i}` })),
});

/** 選ばれた段階（0 が字の最も大きい段階） */
const stage = (blocks: PairingBlock[], others: string[] = []) => {
  const sheet: PairingSheet = { heading: '第1試合', blocks, others };
  return PAIRING_DISPLAY_LAYOUTS.indexOf(choosePairingDisplayLayout(sheet));
};

const SMALLEST = PAIRING_DISPLAY_LAYOUTS.length - 1;
const TITLE = '【団体戦】東 vs 西';

describe('choosePairingDisplayLayout', () => {
  test.each([
    [1, 0, 1],
    [7, 0, 1],
    [8, 1, 2],
    [26, 1, 2],
    [27, 2, 2],
    [34, 2, 2],
    [35, 3, 3],
    [60, 3, 3],
  ])('個人戦 %i 組なら，収まる中で字が最も大きい段階 %i（%i 列）を選ぶ', (count, expectedStage, columns) => {
    expect(stage([block(count)])).toBe(expectedStage);
    expect(PAIRING_DISPLAY_LAYOUTS[expectedStage].columns).toBe(columns);
  });

  test('組数を増やしても，字が大きくなったり列が減ったりしない', () => {
    const stages = Array.from({ length: 80 }, (_, i) => stage([block(i + 1)]));
    const columns = stages.map((s) => PAIRING_DISPLAY_LAYOUTS[s].columns);
    expect(stages).toEqual([...stages].sort((a, b) => a - b));
    expect(columns).toEqual([...columns].sort((a, b) => a - b));
  });

  test.each([61, 500])('どれにも収まらない %i 組なら，字の最も小さい段階にする', (count) => {
    expect(stage([block(count)])).toBe(SMALLEST);
  });

  test('団体戦の見出しも 1 行に数える', () => {
    expect(stage([block(7)])).toBe(0);
    expect(stage([block(7, TITLE)])).toBe(1);
  });

  test('折り返す長いチーム名は，折り返した行も数える', () => {
    expect(stage([block(6, TITLE)])).toBe(0);
    expect(stage([block(6, `【団体戦】${'東'.repeat(15)} vs ${'西'.repeat(15)}`)])).toBe(1);
  });

  test('未対戦が多くて折り返すときは，その行も数える', () => {
    expect(stage([block(5)], ['未対戦: 山田'])).toBe(0);
    expect(stage([block(5)], [`未対戦: ${Array(12).fill('山田太郎').join('、')}`])).toBe(1);
  });

  test('休みと未対戦は，それぞれの行を数える', () => {
    expect(stage([block(6)], ['休み: 山田'])).toBe(0);
    expect(stage([block(6)], ['休み: 山田', '未対戦: 鈴木'])).toBe(1);
  });

  test('まとまりの間の余白も数える', () => {
    // どちらも行は合わせて 7 行で，まとまりの数だけが違う
    expect(stage([block(5, TITLE)], ['休み: 山田'])).toBe(0);
    expect(stage([block(2, TITLE), block(2, '【個人戦】')], ['休み: 山田'])).toBe(1);
  });

  test('まとまりごとの端数の組も 1 行に数える', () => {
    // 1 組ずつの団体戦は，列を増やしても見出しと合わせて 2 行ずつ使う
    expect(stage([block(5)])).toBe(0);
    expect(stage(Array.from({ length: 5 }, () => block(1, TITLE)))).toBe(1);
    expect(stage(Array.from({ length: 6 }, () => block(1, TITLE)))).toBe(2);
  });

  // SPEC_01「対戦決定」: 1280×720 で 20 組まではスクロールしない
  test('20 組は，休み・未対戦があっても字の最も小さい段階にせずに収まる', () => {
    expect(stage([block(20)], ['休み: 山田', '未対戦: 鈴木'])).toBe(1);
  });

  test('20 組が団体戦 2 つと個人戦に分かれると，見出しと余白の分だけ段階が下がる', () => {
    // 2 列では 17.2 行で収まらず，3 列なら 14.2 行で収まる
    const blocks = [block(5, TITLE), block(5, TITLE), block(10, '【個人戦】')];
    expect(stage(blocks, ['休み: 山田', '未対戦: 鈴木'])).toBe(3);
  });
});

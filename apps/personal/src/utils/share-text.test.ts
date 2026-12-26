import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import type { MatchRecord } from '@personal/types/records';
import { toMatchRecord } from '@personal/utils/convert';
import { buildShareText } from '@personal/utils/share-text';
import { summarize } from '@personal/utils/summary';

/** 自分（player-1）の対戦の記録を作る（初期値は 2026-03-15 の未記録の個人戦） */
const record = (overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  ...toMatchRecord(createMatch(), 'player-1', new Map()),
  ...overrides,
});

const share = (records: MatchRecord[]) =>
  buildShareText({
    scopeLabel: '今年度・東京会',
    summary: summarize(records),
    practiceDays: 2,
  });

describe('buildShareText', () => {
  test('条件・勝率・勝敗・対戦数・練習日数を入れる', () => {
    const text = share([
      record({ result: 'win' }),
      record({ result: 'win' }),
      record({ result: 'loss' }),
      record({ result: 'unrecorded' }),
    ]);
    expect(text).toContain('今年度・東京会');
    expect(text).toContain('勝率 66.7%');
    expect(text).toContain('2勝1敗・未記録1');
    expect(text).toContain('対戦数 4');
    expect(text).toContain('練習日数 2日');
  });

  test('相手・備考・団体戦の名前が違っても，文章は変わらない（ほかの人の情報を入れない）', () => {
    const named = record({
      result: 'win',
      opponentId: '山田太郎',
      note: '佐藤さんと練習',
      teamMatchLabel: '紅 vs 白',
    });
    expect(share([named])).toBe(share([record({ result: 'win' })]));
    expect(share([named])).not.toMatch(/山田|佐藤|紅/);
  });

  test('勝敗が 1 つも無ければ勝率は「-」，全敗なら 0%', () => {
    expect(share([record({ result: 'unrecorded' })])).toContain('勝率 -（');
    expect(share([record({ result: 'loss' })])).toContain('勝率 0%（');
  });
});

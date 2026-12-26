import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import type { MatchRecord, Opponent } from '@personal/types/records';
import { toMatchRecord } from '@personal/utils/convert';
import { filterHistory, type ResultFilter } from '@personal/utils/history-filter';

/** 自分（player-1）の対戦の記録を作る（初期値は 2026-03-15 の未記録の個人戦） */
const record = (overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  ...toMatchRecord(createMatch(), 'player-1', new Map()),
  ...overrides,
});

const opponents: Opponent[] = [
  { id: 'sato', clubId: 'club-1', name: '佐藤花子', kana: 'さとうはなこ', deleted: true },
  { id: 'yamada', clubId: 'club-1', name: '山田太郎', kana: 'やまだたろう', deleted: false },
];

const records = [
  record({ id: 'm1', opponentId: 'sato', result: 'win' }),
  record({ id: 'm2', opponentId: 'yamada', result: 'loss' }),
  record({ id: 'm3', opponentId: 'yamada', result: 'unrecorded' }),
  record({ id: 'm4', opponentId: 'yamada', result: 'win' }),
];

describe('filterHistory', () => {
  test.each<[ResultFilter, string, string[]]>([
    ['all', '', ['m1', 'm2', 'm3', 'm4']],
    ['win', '', ['m1', 'm4']],
    ['loss', '', ['m2']],
    ['unrecorded', '', ['m3']],
    // 名前（削除済みの相手も含む）・よみ・ローマ字
    ['all', '佐藤', ['m1']],
    ['all', 'やまだ', ['m2', 'm3', 'm4']],
    ['all', ' yamada ', ['m2', 'm3', 'm4']],
    ['win', '山田', ['m4']],
    ['loss', '佐藤', []],
  ])('勝敗「%s」・相手「%s」', (result, keyword, expected) => {
    expect(filterHistory(records, opponents, { result, keyword }).map((r) => r.id)).toEqual(
      expected,
    );
  });
});

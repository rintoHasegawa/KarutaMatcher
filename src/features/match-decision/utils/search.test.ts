// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';

import { generateAllPairings, searchBestMatches, isPairingEqual } from './search';
import type { MatchPlayer, MatchRecord } from './types';

describe('generateAllPairings', () => {
  test('空のリストでは空の組み合わせを 1 つ返す', () => {
    const result = generateAllPairings([]);
    expect(result).toEqual([[]]);
  });

  test('2 人の場合は 1 通り', () => {
    const result = generateAllPairings(['p1', 'p2']);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual([{ player1Id: 'p1', player2Id: 'p2' }]);
  });

  test('4 人の場合は 3 通り', () => {
    const result = generateAllPairings(['p1', 'p2', 'p3', 'p4']);
    expect(result).toHaveLength(3);
  });

  test('6 人の場合は 15 通り', () => {
    const result = generateAllPairings(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
    expect(result).toHaveLength(15);
  });

  test('全ペアリングで各選手が一度ずつ登場する', () => {
    const ids = ['p1', 'p2', 'p3', 'p4'];
    const result = generateAllPairings(ids);

    for (const pairing of result) {
      const usedIds = pairing.flatMap((p) => [p.player1Id, p.player2Id]);
      expect(usedIds.sort()).toEqual(ids.sort());
    }
  });
});

describe('searchBestMatches', () => {
  const players: MatchPlayer[] = [
    { id: 'p1', name: 'A選手', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
    { id: 'p2', name: 'B選手', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
    { id: 'p3', name: 'C選手', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
    { id: 'p4', name: 'D選手', rank: 'D', grade_option_id: null, name_kana: '', is_active: true },
  ];

  test('偶数人数で対戦案を返す', () => {
    const result = searchBestMatches(players, []);
    expect(result.pairs).toHaveLength(2);
    expect(result.restPlayer).toBeNull();
    expect(result.score).toBeGreaterThanOrEqual(0);
  });

  test('級差が小さい組み合わせが選ばれる（履歴なし）', () => {
    const result = searchBestMatches(players, []);
    // A-B + C-D（級差合計2）が A-D + B-C（級差合計4）より良い
    const allIds = result.pairs.flatMap((p) => [p.player1.id, p.player2.id]).sort();
    expect(allIds).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  test('連続対戦を回避する組み合わせが選ばれる', () => {
    const history: MatchRecord[] = [
      createMatch({ player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'B', date: '2026-03-22', match_no: 1 }),
      createMatch({ player1_id: 'p3', player2_id: 'p4', player1_rank: 'C', player2_rank: 'D', date: '2026-03-22', match_no: 1 }),
    ];

    const result = searchBestMatches(players, history);

    // p1-p2 と p3-p4 は連続になるので回避されるはず
    const hasPrevPair = result.pairs.some(
      (p) =>
        (p.player1.id === 'p1' && p.player2.id === 'p2') ||
        (p.player1.id === 'p2' && p.player2.id === 'p1'),
    );
    expect(hasPrevPair).toBe(false);
  });

  test('固定ペアが含まれる', () => {
    const result = searchBestMatches(players, [], {
      fixedPairs: [{ player1Id: 'p1', player2Id: 'p4' }],
    });

    const hasFixedPair = result.pairs.some(
      (p) =>
        (p.player1.id === 'p1' && p.player2.id === 'p4') ||
        (p.player1.id === 'p4' && p.player2.id === 'p1'),
    );
    expect(hasFixedPair).toBe(true);
  });

  test('休み選手が設定される', () => {
    const restPlayer = { id: 'p5', name: 'E選手', rank: 'E', grade_option_id: null, name_kana: '', is_active: true };
    const result = searchBestMatches(players, [], { restPlayer });
    expect(result.restPlayer).toEqual(restPlayer);
  });

  test('全員が固定ペアの場合も動作する', () => {
    const result = searchBestMatches(players, [], {
      fixedPairs: [
        { player1Id: 'p1', player2Id: 'p2' },
        { player1Id: 'p3', player2Id: 'p4' },
      ],
    });
    expect(result.pairs).toHaveLength(2);
  });

  test('2 人だけの場合', () => {
    const twoPlayers = players.slice(0, 2);
    const result = searchBestMatches(twoPlayers, []);
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0].player1.id).toBe('p1');
    expect(result.pairs[0].player2.id).toBe('p2');
  });

  test('時間制限が機能する（大人数でもタイムアウトで結果を返す）', () => {
    const manyPlayers: MatchPlayer[] = Array.from({ length: 12 }, (_, i) => ({
      id: `p${i + 1}`,
      name: `選手${i + 1}`,
      name_kana: '',
      rank: (['A', 'B', 'C', 'D', 'E', 'F'] as const)[i % 6],
      grade_option_id: null,
      is_active: true,
    }));

    const result = searchBestMatches(manyPlayers, [], {
      settings: { timeLimitMs: 100, weights: { W1: 1000, W2: 5, W3: 3, W4: 15 } },
    });

    expect(result.pairs).toHaveLength(6);
  });

  test('excludePairing で前回と同じ組み合わせを回避する', () => {
    const result1 = searchBestMatches(players, []);
    const prevPairing = result1.pairs.map((p) => ({
      player1Id: p.player1.id,
      player2Id: p.player2.id,
    }));

    const result2 = searchBestMatches(players, [], { excludePairing: prevPairing });

    // 4人3通りなので別の組み合わせが返る
    const isSame = isPairingEqual(
      result2.pairs.map((p) => ({ player1Id: p.player1.id, player2Id: p.player2.id })),
      prevPairing,
    );
    expect(isSame).toBe(false);
  });

  test('excludePairing で全パターン除外不可の場合はフォールバック', () => {
    // 2人の場合は1通りしかないので除外できない
    const twoPlayers = players.slice(0, 2);
    const prevPairing = [{ player1Id: 'p1', player2Id: 'p2' }];

    const result = searchBestMatches(twoPlayers, [], { excludePairing: prevPairing });
    // フォールバックで結果が返る
    expect(result.pairs).toHaveLength(1);
  });
});

describe('isPairingEqual', () => {
  test('同じペアリングは true', () => {
    const a = [{ player1Id: 'p1', player2Id: 'p2' }, { player1Id: 'p3', player2Id: 'p4' }];
    const b = [{ player1Id: 'p1', player2Id: 'p2' }, { player1Id: 'p3', player2Id: 'p4' }];
    expect(isPairingEqual(a, b)).toBe(true);
  });

  test('ペア内の順序が逆でも true', () => {
    const a = [{ player1Id: 'p1', player2Id: 'p2' }];
    const b = [{ player1Id: 'p2', player2Id: 'p1' }];
    expect(isPairingEqual(a, b)).toBe(true);
  });

  test('ペアの並び順が異なっても true', () => {
    const a = [{ player1Id: 'p1', player2Id: 'p2' }, { player1Id: 'p3', player2Id: 'p4' }];
    const b = [{ player1Id: 'p3', player2Id: 'p4' }, { player1Id: 'p1', player2Id: 'p2' }];
    expect(isPairingEqual(a, b)).toBe(true);
  });

  test('異なるペアリングは false', () => {
    const a = [{ player1Id: 'p1', player2Id: 'p2' }, { player1Id: 'p3', player2Id: 'p4' }];
    const b = [{ player1Id: 'p1', player2Id: 'p3' }, { player1Id: 'p2', player2Id: 'p4' }];
    expect(isPairingEqual(a, b)).toBe(false);
  });

  test('長さが異なれば false', () => {
    const a = [{ player1Id: 'p1', player2Id: 'p2' }];
    const b = [{ player1Id: 'p1', player2Id: 'p2' }, { player1Id: 'p3', player2Id: 'p4' }];
    expect(isPairingEqual(a, b)).toBe(false);
  });

  test('空配列同士は true', () => {
    expect(isPairingEqual([], [])).toBe(true);
  });
});

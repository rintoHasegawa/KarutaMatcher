// @vitest-environment node
import { afterEach, beforeEach, describe, test, expect, vi } from 'vitest';

import { DEFAULT_WEIGHTS, MATCH_PREFERENCE_LABELS } from '@/constants/match';
import { createMatch } from '@/test-utils/fixtures/match';
import { createSeededRandom } from '@/test-utils/seeded-random';

import { calculateTotalScore } from './scoring';
import { generateAllPairings, searchBestMatches } from './search';
import type { FixedPair, MatchPlayer, MatchPreference, MatchProposal, MatchRecord, PreferenceMap } from './types';

// 2 つの組み合わせが，ペアの並び順・ペア内の向きを無視して同じか（探索結果の比較用）
function isPairingEqual(a: FixedPair[], b: FixedPair[]): boolean {
  if (a.length !== b.length) return false;
  const normalize = (p: FixedPair) => [p.player1Id, p.player2Id].sort().join(':');
  const setA = new Set(a.map(normalize));
  return b.every((p) => setA.has(normalize(p)));
}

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

// 探索のテストが頼る補助関数の正しさを守る
describe('isPairingEqual（テスト用の補助関数）', () => {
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

/**
 * 仕様（SPEC_01「探索方式」）:
 * - 自動で組む選手が 14 人以下なら全部の組み合わせを調べ，スコアが最小の解を採用する
 * - 14 人を超えるときは局所探索にする
 * - 制限時間経過時点でのスコア最良の解を採用する
 */
describe('searchBestMatches の探索方式', () => {
  const RANKS = ['A', 'B', 'C', 'D', 'E', 'F'];

  /** p0, p1, ... の選手を作る（級は指定が無ければ A〜F を順に繰り返す） */
  const mkPlayers = (count: number, rankOf = (i: number) => RANKS[i % 6]): MatchPlayer[] =>
    Array.from({ length: count }, (_, i) => ({
      id: `p${i}`, name: `選手${i}`, name_kana: '', rank: rankOf(i), grade_option_id: null, is_active: true,
    }));

  /** 新しい順の履歴を作る（1 日 1 試合．毎試合，無作為に全員を組む） */
  function mkHistory(players: MatchPlayer[], matchCount: number, random: () => number): MatchRecord[] {
    return Array.from({ length: matchCount }, (_, day) => {
      const rest = [...players];
      const take = () => rest.splice(Math.floor(random() * rest.length), 1)[0];
      return Array.from({ length: players.length / 2 }, () => {
        const [a, b] = [take(), take()];
        return createMatch({
          player1_id: a.id, player2_id: b.id, player1_rank: a.rank, player2_rank: b.rank,
          date: `2026-03-${String(20 - day).padStart(2, '0')}`, match_no: 1,
        });
      });
    }).flat();
  }

  function mkPreferences(players: MatchPlayer[], random: () => number): PreferenceMap {
    const kinds = Object.keys(MATCH_PREFERENCE_LABELS) as MatchPreference[];
    return new Map(
      players.filter(() => random() < 0.6).map((p) => [p.id, kinds[Math.floor(random() * kinds.length)]]),
    );
  }

  const idsOf = (result: MatchProposal): FixedPair[] =>
    result.pairs.map((p) => ({ player1Id: p.player1.id, player2Id: p.player2.id }));

  /** ペアの並びと，ペアの中の順をどちらも逆にする */
  const flipped = (pairs: FixedPair[]): FixedPair[] =>
    pairs.map((p) => ({ player1Id: p.player2Id, player2Id: p.player1Id })).reverse();

  function expectComplete(result: MatchProposal, players: MatchPlayer[]) {
    const used = idsOf(result).flatMap((p) => [p.player1Id, p.player2Id]);
    expect(used.sort()).toEqual(players.map((p) => p.id).sort());
  }

  // 対戦経験スコアは今の時刻で変わるため固定する．固定した時計では時間切れは起きない
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-22T03:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('14 人以下は，全部の案を採点して選んだ結果と一致する', () => {
    const FIXED = [{ player1Id: 'p5', player2Id: 'p2' }];

    /** 全部の案を calculateTotalScore で採点し，最小の案（同点なら先の案）を選ぶ */
    function bruteForce(
      players: MatchPlayer[],
      history: MatchRecord[],
      { fixedPairs, excludePairing, preferences }: {
        fixedPairs: FixedPair[]; excludePairing?: FixedPair[]; preferences: PreferenceMap;
      },
    ) {
      const fixedIds = new Set(fixedPairs.flatMap((p) => [p.player1Id, p.player2Id]));
      const autoIds = players.map((p) => p.id).filter((id) => !fixedIds.has(id));
      let best = { pairs: [] as FixedPair[], score: Infinity };
      for (const auto of generateAllPairings(autoIds)) {
        const pairs = [...fixedPairs, ...auto];
        if (excludePairing && isPairingEqual(pairs, excludePairing)) continue;
        const score = calculateTotalScore(pairs, players, history, { preferences });
        if (score < best.score) best = { pairs, score };
      }
      return best;
    }

    const cases = [1, 2, 3].flatMap((seed) =>
      [false, true].flatMap((hasFixed) =>
        [false, true].map((hasPreferences) => ({ seed, hasFixed, hasPreferences })),
      ),
    );

    test.each(cases)(
      '8 人（種 $seed，固定ペア $hasFixed，希望 $hasPreferences）．最良の案を避けたときも一致する',
      ({ seed, hasFixed, hasPreferences }) => {
        const random = createSeededRandom(seed);
        const players = mkPlayers(8, () => RANKS[Math.floor(random() * 6)]);
        const history = mkHistory(players, 4, random);
        const base = {
          fixedPairs: hasFixed ? FIXED : [],
          preferences: hasPreferences ? mkPreferences(players, random) : (new Map() as PreferenceMap),
        };

        const best = bruteForce(players, history, base);
        const result = searchBestMatches(players, history, base);
        expect(idsOf(result)).toEqual(best.pairs);
        expect(result.score).toBe(best.score);

        const excluding = { ...base, excludePairing: flipped(best.pairs) };
        const second = bruteForce(players, history, excluding);
        const secondResult = searchBestMatches(players, history, excluding);
        expect(idsOf(secondResult)).toEqual(second.pairs);
        expect(secondResult.score).toBe(second.score);
        expect(isPairingEqual(idsOf(secondResult), best.pairs)).toBe(false);
      },
    );
  });

  describe('14 人と 16 人の境目', () => {
    test('自動で組むのが 14 人なら，乱数を使わず最小の案を返す（固定した 2 人は数えない）', () => {
      const random = vi.fn(createSeededRandom(1));
      // 級ごとに偶数人なので，同じ級どうしで組めば 0 点
      const players = mkPlayers(16, (i) => RANKS[i % 4]);
      const fixedPairs = [{ player1Id: 'p4', player2Id: 'p0' }];
      const result = searchBestMatches(players, [], { fixedPairs, random });

      expectComplete(result, players);
      expect(result.score).toBe(0);
      expect(random).not.toHaveBeenCalled();
    });

    test('16 人は局所探索で，同じ級どうしの最小の案（0 点）を見つける', () => {
      const random = vi.fn(createSeededRandom(1));
      const players = mkPlayers(16, (i) => RANKS[i % 4]);
      const result = searchBestMatches(players, [], { random });

      expectComplete(result, players);
      expect(result.score).toBe(0);
      expect(random).toHaveBeenCalled();
    });
  });

  describe('16 人以上', () => {
    test.each([1, 2, 3])('16 人で，無作為に組んだどの案より点数が良い（種 %i）', (seed) => {
      const random = createSeededRandom(seed);
      const players = mkPlayers(16);
      const history = mkHistory(players, 5, random);
      const preferences = mkPreferences(players, random);
      const result = searchBestMatches(players, history, { preferences, random });

      expectComplete(result, players);
      expect(result.score).toBeCloseTo(calculateTotalScore(idsOf(result), players, history, { preferences }), 6);
      for (let i = 0; i < 50; i++) {
        const pairs = mkHistory(players, 1, random).map((m) => ({ player1Id: m.player1_id, player2Id: m.player2_id }));
        expect(result.score).toBeLessThan(calculateTotalScore(pairs, players, history, { preferences }));
      }
    });

    test.each([40, 100])('%i 人でも全員が 1 回ずつ入り，直前と同じ相手を避ける', (count) => {
      vi.useRealTimers();
      const random = createSeededRandom(1);
      const players = mkPlayers(count);
      const history = mkHistory(players, 2, random);
      const result = searchBestMatches(players, history, {
        settings: { timeLimitMs: 150, weights: DEFAULT_WEIGHTS },
        random,
      });

      expectComplete(result, players);
      expect(result.pairs.filter((p) => p.note !== '')).toEqual([]);
    });

    test('乱数を渡さなくても組める', () => {
      const players = mkPlayers(16);
      expectComplete(searchBestMatches(players, []), players);
    });

    test('固定ペアが指定した順・向きのまま先頭に並び，点数にも入る', () => {
      const random = createSeededRandom(2);
      const players = mkPlayers(20);
      const history = mkHistory(players, 3, random);
      const fixedPairs = [
        { player1Id: 'p11', player2Id: 'p0' },
        { player1Id: 'p3', player2Id: 'p7' },
      ];
      const result = searchBestMatches(players, history, { fixedPairs, random });

      expectComplete(result, players);
      expect(idsOf(result).slice(0, 2)).toEqual(fixedPairs);
      expect(result.score).toBeCloseTo(calculateTotalScore(idsOf(result), players, history), 6);
    });
  });

  describe('前回と同じ組み合わせを避ける（excludePairing）', () => {
    const FIXED = [{ player1Id: 'p9', player2Id: 'p1' }];

    /** 自動で組む人数が 14 人以下・超える場合の両方で，固定ペアあり・なし */
    const cases = [
      { count: 10, fixedPairs: [] },
      { count: 10, fixedPairs: FIXED },
      { count: 16, fixedPairs: [] },
      { count: 18, fixedPairs: FIXED },
    ];

    function setUp({ count, fixedPairs }: (typeof cases)[number]) {
      const players = mkPlayers(count);
      const history = mkHistory(players, 3, createSeededRandom(7));
      const search = (excludePairing?: FixedPair[]) =>
        searchBestMatches(players, history, { fixedPairs, excludePairing, random: createSeededRandom(1) });
      return { players, search, best: search() };
    }

    test.each(cases)('$count 人・固定ペア $fixedPairs.length 組: 並びと向きが逆でも避ける', (c) => {
      const { players, search, best } = setUp(c);
      // 同じ乱数なので，避けなければ同じ案になる
      expect(idsOf(search())).toEqual(idsOf(best));

      const result = search(flipped(idsOf(best)));

      expectComplete(result, players);
      expect(isPairingEqual(idsOf(result), idsOf(best))).toBe(false);
      expect(idsOf(result).slice(0, c.fixedPairs.length)).toEqual(c.fixedPairs);
      // 1e-6 は，足す順の違いによる丸め誤差の分
      expect(result.score).toBeGreaterThanOrEqual(best.score - 1e-6);
    });

    test.each(cases)('$count 人・固定ペア $fixedPairs.length 組: 前回と人数・顔ぶれ・固定ペアが違えば結果を変えない', (c) => {
      const { search, best } = setUp(c);
      const previous = idsOf(best);

      // 前回のほうが少ない・多い
      expect(search(previous.slice(1))).toEqual(best);
      expect(search([...previous, { player1Id: 'x1', player2Id: 'x2' }])).toEqual(best);
      // 前回だけにいた選手がいる
      expect(search([...previous.slice(0, -1), { player1Id: 'x1', player2Id: 'x2' }])).toEqual(best);
      if (c.fixedPairs.length > 0) {
        // 前回は，今の固定ペアの 2 人が別々の相手と組んでいた
        const [fixed, other, ...rest] = previous;
        const swapped = [
          { player1Id: fixed.player1Id, player2Id: other.player1Id },
          { player1Id: fixed.player2Id, player2Id: other.player2Id },
          ...rest,
        ];
        expect(search(swapped)).toEqual(best);
      }
    });

    test('固定ペアのほかに 2 人しかいなければ，避けずに組む', () => {
      const players = mkPlayers(4);
      const fixedPairs = [{ player1Id: 'p0', player2Id: 'p1' }];
      const previous = [...fixedPairs, { player1Id: 'p2', player2Id: 'p3' }];
      const result = searchBestMatches(players, [], { fixedPairs, excludePairing: previous });

      expect(idsOf(result)).toEqual(previous);
      expect(result.score).toBe(calculateTotalScore(previous, players, []));
    });
  });

  describe('制限時間', () => {
    test.each([4, 14, 16, 100])('0 ミリ秒でも，全員が入った案を 1 つ返す（%i 人）', (count) => {
      // 時計を見るたびに 1 ミリ秒進める（最初の確認で時間切れになる）
      let now = Date.parse('2026-03-22T03:00:00Z');
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now++);
      const players = mkPlayers(count);
      const result = searchBestMatches(players, [], { settings: { timeLimitMs: 0, weights: DEFAULT_WEIGHTS } });
      const checks = clock.mock.calls.length;
      clock.mockRestore();

      expectComplete(result, players);
      expect(result.score).toBeCloseTo(calculateTotalScore(idsOf(result), players, []), 6);
      expect(checks).toBeLessThan(10);
    });
  });

  test.each([3, 15, 17])('自動で組む人数が奇数（%i 人）なら，対戦案なしを返す', (count) => {
    expect(searchBestMatches(mkPlayers(count), [])).toEqual({ pairs: [], score: Infinity, restPlayer: null });
  });
});

import { describe, expect, test } from 'vitest';

import {
  addsDuplicatePlayers,
  EMPTY_PAIRING,
  hasMovedAway,
  isPairingSettled,
  isSameMatch,
  parsePairing,
  rebasePairing,
  resolvePairing,
  savedPairing,
  type PairingComposition,
} from './pairing-composition';

// 仕様（Issue #258）: 1 試合の組み合わせ（入れ替え・ペアの追加と削除・休み）は全体を 1 つの欄とみなす．
// 保存済みの内容に，編集を始めたとき（base）から変えた分だけを重ねて見せる

type Pairs = PairingComposition['pairs'];

function composition(overrides: Partial<PairingComposition> = {}): PairingComposition {
  return { pairs: {}, deleted: [], added: [], rest: null, ...overrides };
}

const M1: Pairs = { m1: ['a', 'b'] };
const M1_M2: Pairs = { m1: ['a', 'b'], m2: ['c', 'd'] };

describe('savedPairing', () => {
  test('対戦の並び順が違っても，同じ内容なら同じ JSON になる', () => {
    const rows = [
      { id: 'm2', player1_id: 'c', player2_id: 'd' },
      { id: 'm1', player1_id: 'a', player2_id: 'b' },
    ];
    const saved = savedPairing(rows, 'e');
    expect(saved).toEqual(composition({ pairs: M1_M2, rest: 'e' }));
    expect(JSON.stringify(saved)).toBe(JSON.stringify(savedPairing([...rows].reverse(), 'e')));
  });

  test('ペアが無ければ空の組み合わせ', () => {
    expect(savedPairing([], null)).toEqual(EMPTY_PAIRING);
  });
});

describe('parsePairing', () => {
  test('正しい形はそのまま受け取り，ID の順に揃える', () => {
    const parsed = parsePairing({
      pairs: { m2: ['c', 'd'], m1: ['a', 'b'] },
      deleted: ['m2', 'm1'],
      added: [['e', 'f']],
      rest: 'g',
    });
    expect(parsed).toEqual({ pairs: M1_M2, deleted: ['m1', 'm2'], added: [['e', 'f']], rest: 'g' });
    expect(Object.keys(parsed!.pairs)).toEqual(['m1', 'm2']);
  });

  test('空の組み合わせも受け取る', () => {
    expect(parsePairing(composition())).toEqual(EMPTY_PAIRING);
  });

  test.each<[string, unknown]>([
    ['null', null],
    ['文字列', 'x'],
    ['pairs が無い', { deleted: [], added: [], rest: null }],
    ['pairs が配列', { ...composition(), pairs: [] }],
    ['ペアの選手が 1 人', { ...composition(), pairs: { m1: ['a'] } }],
    ['ペアの選手が文字列でない', { ...composition(), pairs: { m1: ['a', 1] } }],
    ['選手の ID が空', { ...composition(), pairs: { m1: ['a', ''] } }],
    ['選手の ID が長すぎる', { ...composition(), pairs: { m1: ['a', 'x'.repeat(65)] } }],
    ['deleted が配列でない', { ...composition(), deleted: 'm1' }],
    ['deleted に文字列以外', { ...composition(), deleted: [1] }],
    ['added のペアの形が違う', { ...composition(), added: [['a', 'b', 'c']] }],
    ['rest が未指定', { pairs: {}, deleted: [], added: [] }],
    ['rest がオブジェクト', { ...composition(), rest: {} }],
    ['追加が多すぎる', { ...composition(), added: Array.from({ length: 201 }, () => ['a', 'b']) }],
  ])('形が違えば受け取らない: %s', (_label, value) => {
    expect(parsePairing(value)).toBeUndefined();
  });
});

describe('resolvePairing（保存済みの内容と入力途中の変更の重ね合わせ）', () => {
  const base = composition({ pairs: M1_M2, rest: 'e' });

  test('入力が無ければ保存済みの内容のまま', () => {
    expect(resolvePairing(base, undefined)).toBe(base);
  });

  test('変えたペアは自分の入力，変えていないペアと休みはほかの人の保存した内容になる', () => {
    const value = composition({ pairs: { m1: ['b', 'a'], m2: ['c', 'd'] }, rest: 'e' });
    const saved = composition({ pairs: { m1: ['a', 'b'], m2: ['c', 'x'] }, rest: 'y' });
    expect(resolvePairing(saved, { value, base })).toEqual(
      composition({ pairs: { m1: ['b', 'a'], m2: ['c', 'x'] }, rest: 'y' }),
    );
  });

  test('編集中にほかの人が足したペアも出し，ほかの人が消したペアは出さない', () => {
    const value = composition({ pairs: M1_M2, rest: null });
    const saved = composition({ pairs: { m1: ['a', 'b'], m3: ['x', 'y'] }, rest: 'e' });
    expect(resolvePairing(saved, { value, base })).toEqual(
      composition({ pairs: { m1: ['a', 'b'], m3: ['x', 'y'] }, rest: null }),
    );
  });

  test('削除予定のペアは元に戻せるよう残し，もう無いペアの削除予定は外す', () => {
    const value = { ...base, deleted: ['m1', 'm2'] };
    const saved = composition({ pairs: M1, rest: 'e' });
    expect(resolvePairing(saved, { value, base })).toEqual(
      composition({ pairs: M1, deleted: ['m1'], rest: 'e' }),
    );
  });

  test('保存済みのペアがすべて消えても，追加したペアと変えた休みは残る', () => {
    const value = { ...base, added: [['f', 'g']] as PairingComposition['added'], rest: 'h' };
    expect(resolvePairing(EMPTY_PAIRING, { value, base })).toEqual(
      composition({ added: [['f', 'g']], rest: 'h' }),
    );
  });

  test('保存できて取り直しを待つ間（value と base が同じ）は，保存した内容を出し続ける', () => {
    const value = composition({ pairs: M1_M2, deleted: ['m2'], added: [['f', 'g']] });
    expect(resolvePairing(base, { value, base: value })).toEqual(
      composition({ pairs: M1, added: [['f', 'g']] }),
    );
  });
});

// 仕様（Issue #258）: 画面に出ていたほかの人の保存は，自分が操作した時点で「見たうえでの操作」とみなし，衝突にしない．
// 自分の変更に隠れて見えていない変更と，削除予定にしたペアへの変更は，元のまま残して衝突にする
describe('rebasePairing（さらに操作したときの入力と，元の組み合わせ）', () => {
  const start = composition({ pairs: M1_M2, rest: 'e' });
  const ADDED: PairingComposition['added'] = [['f', 'g']];
  /** start から value まで変えた後，保存済みが saved の画面に change の操作をした結果 */
  function operate(
    value: PairingComposition,
    saved: PairingComposition,
    change: (shown: PairingComposition) => PairingComposition,
  ) {
    const entry = { value, base: start };
    return rebasePairing(entry, change(resolvePairing(saved, entry)), saved, start);
  }

  test('見えている部分（変えていないペア・休み・足されたペア・消えたペア）は，今の保存済みの内容を元にする', () => {
    const saved = composition({ pairs: { m1: ['a', 'x'], m3: ['p', 'q'] }, rest: 'y' });
    const { value, base } = operate({ ...start, added: ADDED }, saved, (shown) => ({
      ...shown,
      rest: 'e',
    }));
    expect(base).toEqual(saved);
    // 休みを始めたときの内容へ戻す操作も，変更として残る
    expect(value).toEqual({ ...saved, added: ADDED, rest: 'e' });
    expect(resolvePairing(saved, { value, base })).toEqual(value);
  });

  test('自分が変えたペアの下に隠れた変更は，元のまま残す', () => {
    const edited = { ...start, pairs: { ...M1_M2, m1: ['b', 'a'] } as Pairs };
    const saved = composition({ pairs: { m1: ['a', 'x'], m2: ['c', 'y'] }, rest: 'e' });
    const { value, base } = operate(edited, saved, (shown) => ({ ...shown, rest: null }));
    expect(base).toEqual(composition({ pairs: { m1: ['a', 'b'], m2: ['c', 'y'] }, rest: 'e' }));
    expect(value).toEqual(composition({ pairs: { m1: ['b', 'a'], m2: ['c', 'y'] }, rest: null }));
  });

  test('自分が変えた休みの下に隠れた変更は，元のまま残す', () => {
    const saved = { ...start, rest: 'y' };
    const { base } = operate({ ...start, rest: 'z' }, saved, (shown) => ({
      ...shown,
      deleted: ['m2'],
    }));
    expect(base.rest).toBe('e');
  });

  test('自分が変えたペアが消されていても，元のまま残す', () => {
    const edited = { ...start, pairs: { ...M1_M2, m1: ['b', 'a'] } as Pairs };
    const saved = composition({ pairs: { m2: ['c', 'd'] }, rest: 'e' });
    const { base } = operate(edited, saved, (shown) => ({ ...shown, rest: null }));
    expect(base.pairs).toEqual(M1_M2);
  });

  test('削除予定のペアへの変更は元のまま残し，自分の変更にはしない', () => {
    const saved = composition({ pairs: { m1: ['a', 'x'], m2: ['c', 'd'] }, rest: 'e' });
    const { value, base } = operate({ ...start, deleted: ['m1'] }, saved, (shown) => ({
      ...shown,
      rest: null,
    }));
    expect(base.pairs).toEqual(M1_M2);
    expect(value.pairs).toEqual(M1_M2);
    expect(value.deleted).toEqual(['m1']);
  });

  test('今の操作で削除を取り消した・削除したペアは，見えている内容を元にする', () => {
    const saved = composition({ pairs: { m1: ['a', 'x'], m2: ['c', 'd'] }, rest: 'e' });
    const edited = { ...start, rest: null };
    const undone = operate({ ...edited, deleted: ['m1'] }, saved, (shown) => ({
      ...shown,
      deleted: [],
    }));
    expect(undone.base.pairs).toEqual(saved.pairs);
    const deleted = operate(edited, saved, (shown) => ({ ...shown, deleted: ['m1'] }));
    expect(deleted.base.pairs).toEqual(saved.pairs);
  });

  test('全ペアが無くなったときは元のペアを残す（後で別の試合に替わったと分かるように）', () => {
    const { base } = operate({ ...start, added: ADDED }, EMPTY_PAIRING, (shown) => ({
      ...shown,
      rest: 'h',
    }));
    expect(base.pairs).toEqual(M1_M2);
    expect(isSameMatch(base, composition({ pairs: { m9: ['p', 'q'] } }))).toBe(false);
  });

  // 保存した直後は，元が「追加・削除を含む保存した内容」になり，保存済みの内容は取り直すまで古い
  test.each<[string, Partial<PairingComposition>]>([
    ['追加', { added: ADDED }],
    ['削除', { deleted: ['m2'] }],
  ])('保存直後（元に%sがある）は，続けて操作しても元を変えない', (_label, change) => {
    const submitted = { ...start, ...change };
    const first = { ...submitted, rest: 'z' };
    expect(rebasePairing({ value: submitted, base: submitted }, first, start, submitted)).toEqual({
      value: first,
      base: submitted,
    });
    const second = { ...submitted, rest: 'w' };
    expect(rebasePairing({ value: first, base: submitted }, second, start, submitted)).toEqual({
      value: second,
      base: submitted,
    });
  });
});

describe('isPairingSettled（入力途中の組み合わせがそのまま保存された状態か）', () => {
  test('同じ内容なら true（空どうしも含む）', () => {
    expect(isPairingSettled(composition({ pairs: M1 }), composition({ pairs: M1 }))).toBe(true);
    expect(isPairingSettled(EMPTY_PAIRING, EMPTY_PAIRING)).toBe(true);
  });

  test('追加したペアは，保存で付いた ID を問わず選手で比べる', () => {
    const value = composition({
      pairs: M1,
      added: [
        ['c', 'd'],
        ['e', 'f'],
      ],
    });
    expect(
      isPairingSettled(value, composition({ pairs: { ...M1, n1: ['e', 'f'], n2: ['c', 'd'] } })),
    ).toBe(true);
    expect(isPairingSettled(value, composition({ pairs: { ...M1, n1: ['e', 'f'] } }))).toBe(false);
    expect(
      isPairingSettled(value, composition({ pairs: { ...M1, n1: ['e', 'f'], n2: ['c', 'x'] } })),
    ).toBe(false);
  });

  test('削除予定のペアは，保存済みの側から消えて初めて true', () => {
    const value = composition({ pairs: M1_M2, deleted: ['m2'] });
    expect(isPairingSettled(value, composition({ pairs: M1_M2 }))).toBe(false);
    expect(isPairingSettled(value, composition({ pairs: M1 }))).toBe(true);
  });

  test('全ペアの削除は，保存済みの側が空になって初めて true', () => {
    const value = composition({ pairs: M1_M2, deleted: ['m1', 'm2'] });
    expect(isPairingSettled(value, composition({ pairs: M1 }))).toBe(false);
    expect(isPairingSettled(value, EMPTY_PAIRING)).toBe(true);
  });

  test.each<[string, PairingComposition]>([
    ['休みが違う', composition({ pairs: M1, rest: 'e' })],
    ['選手が違う', composition({ pairs: { m1: ['a', 'x'] } })],
    ['左右が逆', composition({ pairs: { m1: ['b', 'a'] } })],
    ['ほかの人が足したペアがある', composition({ pairs: M1_M2 })],
    ['ペアが消えている', EMPTY_PAIRING],
  ])('%sなら false', (_label, saved) => {
    expect(isPairingSettled(composition({ pairs: M1 }), saved)).toBe(false);
  });
});

describe('isSameMatch（編集を始めたときの試合と同じか）', () => {
  const base = composition({ pairs: M1_M2 });

  test('1 組でも残っていれば同じ試合（選手が変わっていてもよい）', () => {
    expect(isSameMatch(base, composition({ pairs: { m2: ['x', 'y'], m9: ['p', 'q'] } }))).toBe(
      true,
    );
  });

  test('1 組も残らず別のペアだけなら別の試合（選手が同じでも ID が違えば別）', () => {
    expect(isSameMatch(base, composition({ pairs: { m8: ['a', 'b'], m9: ['c', 'd'] } }))).toBe(
      false,
    );
  });

  test('全ペアが削除されて空になっただけなら同じ試合', () => {
    expect(isSameMatch(base, EMPTY_PAIRING)).toBe(true);
  });

  test('空の試合から編集を始めたなら，ペアが増えても同じ試合', () => {
    expect(isSameMatch(EMPTY_PAIRING, base)).toBe(true);
    expect(isSameMatch(EMPTY_PAIRING, EMPTY_PAIRING)).toBe(true);
  });

  test('削除したペアだけが一致しても，残したペアが無ければ別の試合', () => {
    expect(
      isSameMatch(
        { ...base, deleted: ['m1'] },
        composition({ pairs: { m1: ['a', 'b'], m9: ['p', 'q'] } }),
      ),
    ).toBe(false);
  });
});

describe('hasMovedAway（ペアがすべて別の試合番号へ移ったか）', () => {
  const base = composition({ pairs: M1_M2 });

  test('見つかったペアがすべて別の番号なら true（一部が削除されていてもよい）', () => {
    expect(
      hasMovedAway(
        base,
        [
          { id: 'm1', match_no: 2 },
          { id: 'm2', match_no: 2 },
        ],
        1,
      ),
    ).toBe(true);
    expect(hasMovedAway(base, [{ id: 'm1', match_no: 2 }], 1)).toBe(true);
  });

  test('1 組でも元の番号に残っていれば false', () => {
    expect(
      hasMovedAway(
        base,
        [
          { id: 'm1', match_no: 2 },
          { id: 'm2', match_no: 1 },
        ],
        1,
      ),
    ).toBe(false);
  });

  test('ペアがどこにも無ければ（削除されただけなら）false', () => {
    expect(hasMovedAway(base, [], 1)).toBe(false);
    expect(hasMovedAway(base, [{ id: 'm9', match_no: 2 }], 1)).toBe(false);
  });

  test('空の組み合わせは移りようがないので false', () => {
    expect(hasMovedAway(EMPTY_PAIRING, [{ id: 'm1', match_no: 2 }], 1)).toBe(false);
  });

  test('削除したペアは数えない', () => {
    const deleted = { ...base, deleted: ['m1'] };
    expect(
      hasMovedAway(
        deleted,
        [
          { id: 'm1', match_no: 1 },
          { id: 'm2', match_no: 2 },
        ],
        1,
      ),
    ).toBe(true);
    expect(
      hasMovedAway(
        deleted,
        [
          { id: 'm1', match_no: 2 },
          { id: 'm2', match_no: 1 },
        ],
        1,
      ),
    ).toBe(false);
  });
});

describe('addsDuplicatePlayers（同じ選手が新たに 2 か所以上に入るか）', () => {
  const saved = composition({ pairs: M1_M2, rest: 'e' });

  test('重なりが無ければ false（空・左右の入れ替えも含む）', () => {
    expect(addsDuplicatePlayers(EMPTY_PAIRING, EMPTY_PAIRING)).toBe(false);
    expect(addsDuplicatePlayers({ ...saved, pairs: { ...M1_M2, m1: ['b', 'a'] } }, saved)).toBe(
      false,
    );
  });

  test.each<[string, Partial<PairingComposition>]>([
    ['ペアと別のペア', { pairs: { m1: ['a', 'c'], m2: ['c', 'd'] } }],
    ['1 つのペアの両側', { pairs: { m1: ['a', 'a'], m2: ['c', 'd'] } }],
    ['ペアと休み', { rest: 'a' }],
    ['ペアと追加したペア', { added: [['a', 'z']] }],
    [
      '追加したペアどうし',
      {
        added: [
          ['y', 'z'],
          ['x', 'y'],
        ],
      },
    ],
    ['追加したペアと休み', { added: [['e', 'z']] }],
  ])('%sに同じ選手がいれば true', (_label, change) => {
    expect(addsDuplicatePlayers({ ...saved, ...change }, saved)).toBe(true);
  });

  test('削除予定のペアの選手は，ほかに入れてよい', () => {
    expect(
      addsDuplicatePlayers({ ...saved, deleted: ['m1'], added: [['a', 'z']], rest: 'b' }, saved),
    ).toBe(false);
  });

  test('保存済みの時点で重なっている選手は数えず，新たな重なりだけを止める', () => {
    const already = composition({ pairs: { m1: ['a', 'b'], m2: ['a', 'd'] } });
    expect(addsDuplicatePlayers({ ...already, rest: 'z' }, already)).toBe(false);
    expect(addsDuplicatePlayers({ ...already, rest: 'b' }, already)).toBe(true);
  });
});

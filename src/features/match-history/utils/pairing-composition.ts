import { isSameValue, type SharedEntry } from '@/utils/shared-form-store';

type PlayerPair = [player1Id: string, player2Id: string];

/**
 * 1 試合の組み合わせの編集の全体（入力途中の共有・保存の衝突の判定では，全体を 1 つの欄とみなす）．
 * pairs は対戦の ID の順に並べる（同じ内容なら JSON も同じになるように）
 */
export type PairingComposition = {
  /** 保存済みの対戦の ID → 選手（削除する対戦も，元に戻せるよう残す） */
  pairs: Record<string, PlayerPair>;
  /** 削除する対戦の ID */
  deleted: string[];
  /** 保存前に追加したペア */
  added: PlayerPair[];
  /** 休みの選手 */
  rest: string | null;
};

export const EMPTY_PAIRING: PairingComposition = { pairs: {}, deleted: [], added: [], rest: null };

const ID_MAX_LENGTH = 64;
const MAX_PAIRS = 200;

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= ID_MAX_LENGTH;
}

function parsePair(value: unknown): PlayerPair | null {
  return Array.isArray(value) && value.length === 2 && isId(value[0]) && isId(value[1])
    ? [value[0], value[1]]
    : null;
}

function sortPairs(entries: [string, PlayerPair][]): Record<string, PlayerPair> {
  return Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** 保存済みの組み合わせを，編集の全体の形にする */
export function savedPairing(
  matches: readonly { id: string; player1_id: string; player2_id: string }[],
  rest: string | null,
): PairingComposition {
  return {
    pairs: sortPairs(matches.map((m) => [m.id, [m.player1_id, m.player2_id]])),
    deleted: [],
    added: [],
    rest,
  };
}

/** ほかの画面から届いた組み合わせの形を検証する（形が違えば undefined） */
export function parsePairing(value: unknown): PairingComposition | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { pairs, deleted, added, rest } = value as Record<string, unknown>;
  if (typeof pairs !== 'object' || pairs === null || Array.isArray(pairs)) return undefined;
  if (!Array.isArray(deleted) || !deleted.every(isId) || !Array.isArray(added)) return undefined;
  if (rest !== null && !isId(rest)) return undefined;
  const pairEntries = Object.entries(pairs).map(([id, pair]) => [id, parsePair(pair)] as const);
  const addedPairs = added.map(parsePair);
  if (pairEntries.length > MAX_PAIRS || deleted.length > MAX_PAIRS || added.length > MAX_PAIRS)
    return undefined;
  if (pairEntries.some(([id, pair]) => !isId(id) || !pair) || addedPairs.some((pair) => !pair))
    return undefined;
  return {
    pairs: sortPairs(pairEntries as [string, PlayerPair][]),
    deleted: [...deleted].sort(),
    added: addedPairs as PlayerPair[],
    rest,
  };
}

/**
 * 画面に出す組み合わせを決める．保存済みの組み合わせに，入力途中の変更（編集を始めたときからの差）だけを重ねる
 * （編集していないペアは，ほかの人の保存で変わった内容をそのまま出す）
 */
export function resolvePairing(
  saved: PairingComposition,
  entry: Pick<SharedEntry, 'value' | 'base'> | undefined,
): PairingComposition {
  if (!entry) return saved;
  const value = entry.value as PairingComposition;
  const base = entry.base as PairingComposition;
  // 保存できて，取り直しを待っているところ（追加したペアは保存済みの一覧にまだ無い）
  if (isSameValue(value, base)) {
    const remaining = Object.entries(value.pairs).filter(([id]) => !value.deleted.includes(id));
    return { ...value, pairs: Object.fromEntries(remaining), deleted: [] };
  }
  const pairs = Object.entries(saved.pairs).map(([id, pair]): [string, PlayerPair] => {
    const edited = value.pairs[id];
    // 編集を始めた後にほかの人が足したペア（base に無い）は，入力に含まれていればその内容を出す
    return [id, edited && !isSameValue(edited, base.pairs[id]) ? edited : pair];
  });
  return {
    pairs: Object.fromEntries(pairs),
    deleted: value.deleted.filter((id) => id in saved.pairs),
    added: value.added.filter((pair) => !base.added.some((b) => isSameValue(b, pair))),
    rest: value.rest !== base.rest ? value.rest : saved.rest,
  };
}

/**
 * 入力途中の組み合わせ entry をさらに next に変えるときの，入力と元の組み合わせ（base）を決める．
 * 自分の変更に隠れていない部分は，ほかの人の保存がそのまま画面に出ている．それを見たうえでの操作なので，その部分の
 * 元を今の保存済みの内容 saved に替える（編集を始めたときの内容へ戻す操作も，変更として扱えるように）．
 * 自分の変更に隠れて見えていない部分は元のまま残し，保存のときに衝突として知らせる
 * @param base - 保存で比べる組み合わせ（衝突を知らせた後は，知らせた内容）
 */
export function rebasePairing(
  entry: Pick<SharedEntry, 'value' | 'base'>,
  next: PairingComposition,
  saved: PairingComposition,
  base: PairingComposition,
): { value: PairingComposition; base: PairingComposition } {
  const before = entry.value as PairingComposition;
  const start = entry.base as PairingComposition;
  // 保存した直後で，saved がまだ保存前の内容かもしれない（元が，保存した編集の全体になっている）
  if (isSameValue(before, start) || start.added.length > 0 || start.deleted.length > 0)
    return { value: next, base };

  const isEdited = (id: string) =>
    id in before.pairs && !isSameValue(before.pairs[id], start.pairs[id]);
  const staysDeleted = (id: string) => before.deleted.includes(id) && next.deleted.includes(id);
  const basePairs: Record<string, PlayerPair> = {};
  const valuePairs = { ...next.pairs };
  for (const [id, pair] of Object.entries(saved.pairs)) {
    if (!isEdited(id) && !staysDeleted(id)) {
      basePairs[id] = pair;
      continue;
    }
    if (!base.pairs[id]) continue;
    basePairs[id] = base.pairs[id];
    // 削除だけをしたペアの選手は変えていない（ほかの人が変えた選手を，自分の変更にしない）
    if (!isEdited(id)) valuePairs[id] = base.pairs[id];
  }
  for (const [id, pair] of Object.entries(base.pairs)) {
    if (id in saved.pairs) continue;
    // ペアが 1 組も無くなったときは，後で別の試合に替わったと分かるよう，元のペアを残す（isSameMatch）
    const isMatchEmpty = Object.keys(saved.pairs).length === 0;
    if (isMatchEmpty || isEdited(id) || before.deleted.includes(id)) basePairs[id] = pair;
  }
  return {
    value: { ...next, pairs: sortPairs(Object.entries(valuePairs)) },
    base: {
      pairs: sortPairs(Object.entries(basePairs)),
      deleted: [],
      added: [],
      rest: before.rest !== start.rest ? base.rest : saved.rest,
    },
  };
}

/** 入力途中の組み合わせが，そのまま保存された状態か（追加したペアは保存で ID が付くので，選手で比べる） */
export function isPairingSettled(value: PairingComposition, saved: PairingComposition): boolean {
  if (value.rest !== saved.rest) return false;
  const remaining = Object.entries(value.pairs).filter(([id]) => !value.deleted.includes(id));
  if (!remaining.every(([id, pair]) => isSameValue(saved.pairs[id], pair))) return false;
  const newPairs = Object.entries(saved.pairs)
    .filter(([id]) => !(id in value.pairs) || value.deleted.includes(id))
    .map(([, pair]) => pair.join(' '));
  return isSameValue(newPairs.sort(), value.added.map((pair) => pair.join(' ')).sort());
}

/** まだ残っているペアの対戦の ID（削除する分を除く） */
function remainingIds({ pairs, deleted }: PairingComposition): string[] {
  return Object.keys(pairs).filter((id) => !deleted.includes(id));
}

/**
 * 編集を始めたときの組み合わせ base と，今の保存済みの組み合わせ saved が，同じ試合のものか．
 * 試合が削除されると後ろの試合の番号が詰まるため，同じ番号に別の試合が入ることがある．始めたときのペアが
 * 1 組も残らず別のペアだけになっていれば，別の試合とみなす（全部消して作り直した場合と区別できないが，
 * 別の試合に保存するより，止めて開き直してもらう方が安全）．ペアが 1 組も無くなっただけなら同じ試合とみなす
 */
export function isSameMatch(base: PairingComposition, saved: PairingComposition): boolean {
  const before = remainingIds(base);
  const after = Object.keys(saved.pairs);
  return before.length === 0 || after.length === 0 || before.some((id) => after.includes(id));
}

/** 編集を始めたときの組み合わせ base のペアが，ほかの試合番号に移っているか */
export function hasMovedAway(
  base: PairingComposition,
  dayMatches: readonly { id: string; match_no: number }[],
  matchNo: number,
): boolean {
  const ids = new Set(remainingIds(base));
  const found = dayMatches.filter((m) => ids.has(m.id));
  return found.length > 0 && found.every((m) => m.match_no !== matchNo);
}

/** 2 か所以上（ペア・休み）に入っている選手がいるか */
function duplicatePlayerIds({ pairs, deleted, added, rest }: PairingComposition): Set<string> {
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  const remaining = Object.entries(pairs)
    .filter(([id]) => !deleted.includes(id))
    .map(([, pair]) => pair);
  for (const id of [...remaining.flat(), ...added.flat(), ...(rest ? [rest] : [])]) {
    if (seen.has(id)) duplicated.add(id);
    seen.add(id);
  }
  return duplicated;
}

/**
 * 今の編集を保存すると，同じ選手が新たに 2 か所以上に入るか．
 * ほかの人の保存と入力途中の変更を重ねると起こりうる（保存済みの時点で重なっている選手は，編集を妨げないため数えない）
 */
export function addsDuplicatePlayers(next: PairingComposition, saved: PairingComposition): boolean {
  const existing = duplicatePlayerIds(saved);
  return [...duplicatePlayerIds(next)].some((id) => !existing.has(id));
}

/** 編集を始めたときの組み合わせ base の試合が，今の保存済みの組み合わせ saved では別の試合に替わっているか */
export function isReplacedMatch(
  base: PairingComposition,
  saved: PairingComposition,
  dayMatches: readonly { id: string; match_no: number }[],
  matchNo: number,
): boolean {
  return !isSameMatch(base, saved) || hasMovedAway(base, dayMatches, matchNo);
}

// ── 編集の操作（ペアは，対戦の ID か，追加したペアの並び順を表す仮の ID「new-N」で指す） ──

const NEW_PAIR_ID_PREFIX = 'new-';

type PairPosition = 'player1' | 'player2';

/** 追加したペアを指す仮の ID か */
export function isNewPairId(id: string): boolean {
  return id.startsWith(NEW_PAIR_ID_PREFIX);
}

function newPairIndex(id: string): number {
  return Number(id.slice(NEW_PAIR_ID_PREFIX.length));
}

function withPlayer(pair: PlayerPair, position: PairPosition, playerId: string): PlayerPair {
  return position === 'player1' ? [playerId, pair[1]] : [pair[0], playerId];
}

function replacePair(
  current: PairingComposition,
  id: string,
  pair: PlayerPair,
): PairingComposition {
  if (isNewPairId(id)) {
    const index = newPairIndex(id);
    return { ...current, added: current.added.map((p, i) => (i === index ? pair : p)) };
  }
  return { ...current, pairs: { ...current.pairs, [id]: pair } };
}

/** 編集中のペアを取得する（ほかの人の操作で無くなっていれば undefined） */
export function findPair(current: PairingComposition, id: string): PlayerPair | undefined {
  if (isNewPairId(id)) return current.added[newPairIndex(id)];
  return current.deleted.includes(id) ? undefined : current.pairs[id];
}

/** ペアの片方の選手を変える（ペアが無くなっていれば null） */
export function replacePairPlayer(
  current: PairingComposition,
  id: string,
  position: PairPosition,
  playerId: string,
): PairingComposition | null {
  const pair = findPair(current, id);
  return pair ? replacePair(current, id, withPlayer(pair, position, playerId)) : null;
}

/** 2 か所の選手を入れ替える（同じペアの左右でもよい．どちらかのペアが無くなっていれば null） */
export function swapPairPlayers(
  current: PairingComposition,
  src: { id: string; position: PairPosition },
  dst: { id: string; position: PairPosition },
): PairingComposition | null {
  const srcPair = findPair(current, src.id);
  const dstPair = findPair(current, dst.id);
  if (!srcPair || !dstPair) return null;
  const srcPlayerId = srcPair[src.position === 'player1' ? 0 : 1];
  const dstPlayerId = dstPair[dst.position === 'player1' ? 0 : 1];
  const next = replacePairPlayer(current, src.id, src.position, dstPlayerId);
  return next && replacePairPlayer(next, dst.id, dst.position, srcPlayerId);
}

/** 編集の内容 next を，組み合わせの保存（PUT /api/matches/pairings）に渡す変更にする */
export function toPairingChanges(next: PairingComposition, saved: PairingComposition) {
  return {
    deletes: next.deleted,
    updates: Object.entries(next.pairs)
      .filter(([id, pair]) => !next.deleted.includes(id) && !isSameValue(pair, saved.pairs[id]))
      .map(([id, [player1Id, player2Id]]) => ({ id, player1Id, player2Id })),
    inserts: next.added.map(([player1Id, player2Id]) => ({ player1Id, player2Id })),
    restPlayerId: next.rest,
  };
}

/** 保存するとペアが 1 組も残らないか */
export function hasNoPairs({ pairs, deleted, added }: PairingComposition): boolean {
  return Object.keys(pairs).length === deleted.length && added.length === 0;
}

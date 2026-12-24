import {
  FORM_SHARE_AHEAD_MARGIN_MS,
  FORM_SHARE_DELIVERY_MS,
  FORM_SHARE_MAX_FIELDS,
  FORM_SHARE_SEND_INTERVAL_MS,
  FORM_SHARE_TYPING_MS,
} from '@/constants/realtime';
import {
  isRecord,
  isId,
  isKey,
  readList,
  parseStamp,
  parseEntry,
  parseCleared,
  type SharedEntry,
  type Stamp,
  type Tomb,
  type TombKind,
} from '@/utils/shared-form-message';
import { createStampClock } from '@/utils/stamp-clock';

export type { SharedEntry, Stamp } from '@/utils/shared-form-message';

/**
 * 編集フォームの入力途中の内容を，同じ画面を開いている人と入力欄単位で共有する状態（Issue #258）．
 * DB には残さず，画面どうしが送り合う．React には依存しない（画面からは useSharedForm を使う）．
 *
 * 考え方:
 * - 欄ごとに「保存済みの値（saved）」の上に「入力途中の値（entry）」を重ねて表示する．入力していない欄は，
 *   ほかの人の保存で saved が変われば自動で最新の値になる
 * - 新旧は端末の時計ではなく番号（Lamport 時計: 見たことのある最大の番号 + 1）で決める．番号が同じなら
 *   送った画面の ID の大きい方を採る．どの画面も同じ規則なので，届く順が違っても同じ値に落ち着く．
 *   番号はサーバーの時刻の見積もりより小さくしない（開き直した画面の番号が，前に開いていたときより小さくなると，
 *   番号を教えられない viewer だけが残っているときに，新しい入力が古いとみなされるため）．今の時刻より大きく先の
 *   番号は受け取らない（それに合わせて付けた自分の番号が，ほかの画面に受け取られなくなるため）
 * - entry は「入力を始めたときの保存済みの値（base）」を持ち，後からほかの人が保存しても変えない．
 *   保存時に base を API へ渡し，今の保存済みの値と違えば衝突として止める．変えるのは，今の保存済みの値を
 *   見たうえで入力したとき（衝突を知らせた後・rebaseOnEdit）だけ
 * - 保存・破棄・元の値に戻す操作で終わった番号（tomb）を覚えておき，遅れて届いた古い内容を復活させない．
 *   tomb には，終わらせた画面がそれまでに見ていた入力の番号（seen）を付ける．自分の入力が seen に含まれていれば
 *   「見たうえで終わらせた」ので消し，含まれていなければ（接続が切れていた・行き違った）消さずに番号を付け直して送る
 *
 * 守ること（受信・全件の受け渡し・保存・取り直し・参加・離脱がどの順で重なっても）:
 * 1. 送るのは，保存済みの値から変わっている entry と tomb だけ（変わっていない entry は「入力」ではない）
 * 2. 自分の未保存の入力が消えるのは，次のどれかのときだけ: 保存済みの値と同じになった／見たうえで終わらせられた／
 *    より新しい入力に置き換わった（相手が見ていなかったなら overwritten で知らせる）／対象が無くなった（setSaved の戻り値）
 * 3. 終わった番号以前の入力は，だれから届いても復活しない
 * 4. 別の対象（番号が詰まって替わった試合等）の入力は，受け取っても重ねない（appliesTo）
 * 5. 見るだけの画面は，編集できる人のだれも持っていない入力を出し続けない（dropUnconfirmed）
 */

/** 日本語入力の変換中の欄（確定するまで，ほかの人の入力も保存済みの値の変化も表示に反映しない） */
type Composition = {
  key: string;
  startValue: unknown;
  /** 変換を始めたときの，保存で比べる元の値（変換中に保存済みの値が変わっても，画面には見えないため） */
  startBase: unknown;
  value: unknown;
};

/** 画面に渡す，変わらない写し */
export type SharedFormSnapshot = {
  saved: ReadonlyMap<string, unknown>;
  entries: ReadonlyMap<string, SharedEntry>;
  composition: Composition | null;
  /** 保存を止めた衝突（欄 → 今の保存済みの値） */
  conflicts: ReadonlyMap<string, unknown>;
  /** 入力中の利用者の ID（欄 → 利用者 ID の一覧） */
  typing: ReadonlyMap<string, readonly string[]>;
  /** ほかの人の入力を反映するたびに増える番号（欄ごと） */
  remoteRevisions: ReadonlyMap<string, number>;
  /** 自分の入力が相手に届かないまま，相手の入力に置き換わった欄 */
  overwritten: ReadonlySet<string>;
};

/** 保存に出した時点の入力（保存の間に続けて入力された分と区別するため） */
export type SubmittedEntry = Stamp & { key: string; value: unknown };

export type SharedFormStoreOptions = {
  /**
   * ほかの画面から届いた値の形を検証して返す（形が違えば undefined．その欄は無視する）．
   * 送る側が自由に書ける内容なので，画面が前提にする形でなければ受け入れない
   */
  parseValue: (key: string, value: unknown) => unknown;
  /** 入力途中の値が，保存済みの値で実現されているか（既定は値が同じか） */
  isSettled?: (key: string, value: unknown, saved: unknown) => boolean;
  /**
   * 保存できた値がそのまま保存済みの値になる欄か（既定は true）．
   * 保存で ID が決まる等，取り直すまで保存済みの値が分からない欄は false（取り直すまで入力した値を出し続ける）
   */
  isPlainValue?: (key: string) => boolean;
  /** 入力を始めたときの保存済みの値が，今の保存済みの値と同じ対象のものか（既定は true） */
  appliesTo?: (key: string, base: unknown, saved: unknown) => boolean;
  /**
   * 1 つの欄に複数の部分がある欄で，入力途中の内容 entry をさらに next に変えるときの，入力と元の値（base）を決める．
   * entry を重ねても画面に出ていた，ほかの人の保存は，見たうえでの操作として base に入れる（省略時は base を変えない）
   */
  rebaseOnEdit?: (args: {
    key: string;
    entry: Pick<SharedEntry, 'value' | 'base'>;
    next: unknown;
    saved: unknown;
    base: unknown;
  }) => { value: unknown; base: unknown };
  /** サーバーの時刻の見積もり（ミリ秒．番号の下限に使う．分からなければ 0） */
  now?: () => number;
};

/** ほかの画面への送り方（共有しないときは null） */
export type SharedFormTransport = {
  userId: string;
  send: (payload: Record<string, unknown>) => void;
};

export type SharedFormStore = ReturnType<typeof createSharedFormStore>;

/** 値が同じか（オブジェクトは，呼び出し側がキーの順を揃えて作る前提） */
export function isSameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** a が b より後なら正，前なら負，同じなら 0 */
export function compareStamps(a: Stamp, b: Stamp): number {
  if (a.n !== b.n) return a.n - b.n;
  if (a.c === b.c) return 0;
  return a.c > b.c ? 1 : -1;
}

/** 入力途中の値が，入力を始めたときの保存済みの値から変わっているか */
export function isDirtyEntry(entry: SharedEntry): boolean {
  return !isSameValue(entry.value, entry.base);
}

/** 欄に表示する値（変換中の値 → 入力途中の値 → 保存済みの値の順） */
export function readSharedValue(snapshot: SharedFormSnapshot, key: string): unknown {
  if (snapshot.composition?.key === key) return snapshot.composition.value;
  const entry = snapshot.entries.get(key);
  return entry ? entry.value : snapshot.saved.get(key);
}

/** 入力途中の内容を共有する状態を作る（画面 1 つにつき 1 つ） */
export function createSharedFormStore({
  parseValue,
  isSettled = (_key, value, savedValue) => isSameValue(value, savedValue),
  isPlainValue = () => true,
  appliesTo = () => true,
  rebaseOnEdit,
  now = () => 0,
}: SharedFormStoreOptions) {
  const clientId = crypto.randomUUID();
  let path: string | null = null;
  let transport: SharedFormTransport | null = null;
  const stampClock = createStampClock(now);
  let saved = new Map<string, unknown>();
  let entries = new Map<string, SharedEntry>();
  let tombs = new Map<string, Tomb>();
  /** 見たことのある入力（欄 → 画面の ID → 最大の番号） */
  let observed = new Map<string, Map<string, number>>();
  let composition: Composition | null = null;
  let conflicts = new Map<string, unknown>();
  /**
   * 衝突を知らせた欄の，知らせたときの保存済みの値．もう一度保存を押したときは base の代わりにこれと比べる
   * （知らせた後にさらに別の値で保存されていれば，また止める）．知らせたのはこの画面だけなので共有しない
   */
  let acknowledged = new Map<string, unknown>();
  /** 衝突のうち，入力していない欄のもの（別の欄の変更に伴ってぶつかった）．取り直しで消さず，次の保存まで残す */
  let relatedConflicts = new Set<string>();
  let typing = new Map<string, Map<string, number>>();
  let remoteRevisions = new Map<string, number>();
  let overwritten = new Set<string>();
  /** 自分の入力をした時刻・ほかの画面が持っていると分かった時刻（この端末の中で経過時間を測るだけに使う） */
  let enteredAt = new Map<string, number>();
  let confirmedAt = new Map<string, number>();
  let tombConfirmedAt = new Map<string, number>();
  let pendingEntries = new Set<string>();
  let pendingCleared = new Set<string>();
  let pendingTyping = new Set<string>();
  let sendTimer: ReturnType<typeof setTimeout> | null = null;
  let resendTimer: ReturnType<typeof setTimeout> | null = null;
  let typingTimer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<(snapshot: SharedFormSnapshot) => void>();
  let snapshot = buildSnapshot();

  function buildSnapshot(): SharedFormSnapshot {
    return {
      saved: new Map(saved),
      entries: new Map(entries),
      composition: composition && { ...composition },
      conflicts: new Map(conflicts),
      typing: new Map([...typing].map(([key, users]) => [key, [...users.keys()]])),
      remoteRevisions: new Map(remoteRevisions),
      overwritten: new Set(overwritten),
    };
  }

  function emit() {
    snapshot = buildSnapshot();
    for (const listener of listeners) listener(snapshot);
  }

  /** この欄で見たことのある最大の番号 */
  function lastNumber(key: string): number {
    return Math.max(
      entries.get(key)?.n ?? 0,
      tombs.get(key)?.n ?? 0,
      ...(observed.get(key)?.values() ?? []),
    );
  }

  function nextStamp(key: string): Stamp {
    const { n, isNearLimit } = stampClock.next(lastNumber(key));
    if (isNearLimit) resendLater();
    return { n, c: clientId };
  }

  /** 上限のそばの番号を付けた入力を，相手の時刻が進んで受け取れるようになった頃に送り直す */
  function resendLater() {
    if (!transport || resendTimer) return;
    resendTimer = setTimeout(() => {
      resendTimer = null;
      sendAll();
    }, FORM_SHARE_AHEAD_MARGIN_MS);
  }

  function settled(key: string, value: unknown): boolean {
    return saved.has(key) && isSettled(key, value, saved.get(key));
  }

  function isOtherTarget(key: string, base: unknown): boolean {
    return saved.has(key) && !appliesTo(key, base, saved.get(key));
  }

  /** 相手が見ていない，自分の未保存の入力か（相手の操作で黙って消してはいけない） */
  function isUnseenOwn(key: string, entry: SharedEntry, seen: readonly Stamp[]): boolean {
    return (
      entry.c === clientId &&
      isDirtyEntry(entry) &&
      !settled(key, entry.value) &&
      !seen.some(({ n, c }) => c === entry.c && n >= entry.n)
    );
  }

  function forget(key: string) {
    entries.delete(key);
    conflicts.delete(key);
    acknowledged.delete(key);
    relatedConflicts.delete(key);
  }

  function observe(key: string, stamps: readonly Stamp[]) {
    const seen = observed.get(key) ?? new Map<string, number>();
    for (const { n, c } of stamps) seen.set(c, Math.max(seen.get(c) ?? 0, n));
    observed.set(key, seen);
  }

  function seenStamps(key: string): Stamp[] {
    return [...(observed.get(key) ?? [])].map(([c, n]) => ({ n, c }));
  }

  /** @param seen - 見たうえで終わらせた入力（省略時は，この欄で見たことのある入力の全部） */
  function bury(
    key: string,
    stamp: Stamp,
    kind: TombKind,
    seen: readonly Stamp[] = seenStamps(key),
  ) {
    const current = tombs.get(key);
    if (!current || compareStamps(stamp, current) > 0) {
      tombs.set(key, { n: stamp.n, c: stamp.c, kind, seen });
    }
  }

  /** 自分の入力を置く（番号は新しく付ける） */
  function putOwnEntry(key: string, entry: Omit<SharedEntry, 'n' | 'c' | 'seen'>) {
    const stamp = nextStamp(key);
    observe(key, [stamp]);
    entries.set(key, { ...entry, ...stamp, seen: seenStamps(key) });
    pendingEntries.add(key);
  }

  // ── 送信 ──

  function scheduleSend() {
    if (!transport || sendTimer) return;
    sendTimer = setTimeout(flush, FORM_SHARE_SEND_INTERVAL_MS);
  }

  function send(
    entryKeys: Iterable<string>,
    clearedKeys: Iterable<string>,
    typingKeys: Iterable<string>,
  ) {
    if (!transport || path === null) return;
    const payload = {
      path,
      c: clientId,
      u: transport.userId,
      entries: [...entryKeys].flatMap((key) => {
        const entry = entries.get(key);
        return entry && isDirtyEntry(entry) ? [{ key, ...entry }] : [];
      }),
      cleared: [...clearedKeys].flatMap((key) => {
        const tomb = tombs.get(key);
        return tomb && tomb.kind !== 'gone' ? [{ key, ...tomb }] : [];
      }),
      typing: [...typingKeys],
    };
    if (payload.entries.length + payload.cleared.length + payload.typing.length === 0) return;
    transport.send(payload);
  }

  /** たまっている入力をすぐに送る（保存の直前・画面を離れるときも呼ぶ） */
  function flush() {
    if (sendTimer) clearTimeout(sendTimer);
    sendTimer = null;
    send(pendingEntries, pendingCleared, pendingTyping);
    pendingEntries = new Set();
    pendingCleared = new Set();
    pendingTyping = new Set();
  }

  /** 今の内容を全部送る */
  function sendAll() {
    send(entries.keys(), tombs.keys(), []);
  }

  // ── 入力 ──

  /** 入力の無い欄は今の保存済みの値，入力途中の欄は入力を始めたときの値 */
  function baseOf(key: string): unknown {
    const entry = entries.get(key);
    return entry ? entry.base : saved.get(key);
  }

  /** 値は entry と同じでも，元の値（base）が変わる操作か（entry を重ねて出していた，ほかの人の保存を元に戻す操作） */
  function changesBase(key: string, next: unknown): boolean {
    const entry = entries.get(key);
    if (!entry || !rebaseOnEdit) return false;
    const { base } = rebaseOnEdit({ key, entry, next, saved: saved.get(key), base: entry.base });
    return !isSameValue(base, entry.base);
  }

  /** @param startBase - 入力を始めたときの保存済みの値 */
  function commit(key: string, input: unknown, startBase: unknown = baseOf(key)) {
    const current = entries.get(key);
    let value = input;
    let base = startBase;
    // 衝突を知らせた後の入力は，知らせた値を見たうえでの変更．入力を始めたときの値へ戻す操作も，変更として扱う
    const isNotified = acknowledged.has(key) && !isSameValue(input, acknowledged.get(key));
    if (isNotified) base = acknowledged.get(key);
    if (current && rebaseOnEdit) {
      ({ value, base } = rebaseOnEdit({
        key,
        entry: current,
        next: input,
        saved: saved.get(key),
        base,
      }));
    }
    if (isNotified) acknowledged.set(key, base);
    overwritten.delete(key);
    enteredAt.set(key, performance.now());
    if (isSameValue(value, base)) {
      revert(key);
      return;
    }
    putOwnEntry(key, { u: transport?.userId ?? '', value, base });
    pendingTyping.add(key);
    scheduleSend();
  }

  /**
   * 元の値に戻した欄を「変えていない」に戻す（以後はほかの人の保存に合わせる）．
   * 破棄と違い，見えていた内容を自分で書き換えた操作なので，ほかの人の入力も終わらせる
   */
  function revert(key: string) {
    const stamp = nextStamp(key);
    forget(key);
    bury(key, stamp, 'discarded');
    pendingEntries.delete(key);
    pendingCleared.add(key);
    pendingTyping.add(key);
    scheduleSend();
  }

  // ── 受信 ──

  /** ほかの人の操作で，欄の表示が変わったことを数える */
  function countRemoteChange(key: string) {
    remoteRevisions.set(key, (remoteRevisions.get(key) ?? 0) + 1);
  }

  function receiveEntry(raw: Record<string, unknown>): boolean {
    const parsed = parseEntry(raw, stampClock.limit(), parseValue);
    if (!parsed) return false;
    const { key, entry } = parsed;
    stampClock.witness(entry.n);

    const current = entries.get(key);
    const tomb = tombs.get(key);
    if (tomb && compareStamps(entry, tomb) <= 0) return false;
    if (!isDirtyEntry(entry) || isOtherTarget(key, entry.base)) return false;
    observe(key, [entry, ...entry.seen]);
    const order = current ? compareStamps(entry, current) : 1;
    if (order === 0) confirmedAt.set(key, performance.now());
    if (order <= 0) return false;
    if (current && isUnseenOwn(key, current, entry.seen)) {
      // 既に保存されている値なら，相手がまだ取り直していないだけの可能性が高い．自分の入力を残して送り直す
      if (settled(key, entry.value)) return keepOwnEntry(key, current);
      if (performance.now() - (enteredAt.get(key) ?? 0) >= FORM_SHARE_DELIVERY_MS)
        overwritten.add(key);
    }
    entries.set(key, entry);
    confirmedAt.set(key, performance.now());
    pendingEntries.delete(key);
    countRemoteChange(key);
    return true;
  }

  /** 今の入力 current を，それより新しい番号 tomb で終わらせる（相手が見ていない自分の入力は残す） */
  function finish(key: string, current: SharedEntry, tomb: Tomb): boolean {
    if (isUnseenOwn(key, current, tomb.seen)) {
      // 自分の入力が届かないまま，ほかの人が保存・破棄していた．消さずに番号を付け直して送る
      // （base は変えないので，保存のときに衝突として知らせられる）
      return keepOwnEntry(key, current);
    }
    forget(key);
    countRemoteChange(key);
    return true;
  }

  /** 自分の入力に新しい番号を付け直して送る（相手に届かないまま負けた入力を残すため） */
  function keepOwnEntry(key: string, current: SharedEntry): boolean {
    putOwnEntry(key, current);
    scheduleSend();
    return true;
  }

  function receiveCleared(raw: Record<string, unknown>): boolean {
    const parsed = parseCleared(raw, stampClock.limit());
    if (!parsed) return false;
    const { key, tomb } = parsed;
    stampClock.witness(tomb.n);
    observe(key, tomb.seen);
    bury(key, tomb, tomb.kind, tomb.seen);
    const latest = tombs.get(key);
    if (latest && compareStamps(latest, tomb) === 0) tombConfirmedAt.set(key, performance.now());

    const current = entries.get(key);
    if (!current) return false;
    const order = compareStamps(current, tomb);
    if (order > 0) return false;
    if (order < 0) return finish(key, current, tomb);
    if (tomb.kind === 'saved') markEntrySaved(key, current);
    else forget(key);
    countRemoteChange(key);
    return true;
  }

  /** ほかの画面が，だれも持っていないとみなして片付けた入力を片付ける（自分の入力は残す） */
  function receiveDropped(raw: Record<string, unknown>): boolean {
    const stamp = parseStamp(raw, stampClock.limit());
    const { key } = raw;
    if (!stamp || !isKey(key)) return false;
    const entry = entries.get(key);
    if (!entry || entry.c === clientId || compareStamps(entry, stamp) !== 0) return false;
    forget(key);
    return true;
  }

  /** 保存された入力を片付ける（取り直しを待つ間に，保存前の値へ一瞬戻って見えないようにする） */
  function markEntrySaved(key: string, entry: SharedEntry) {
    forget(key);
    if (isPlainValue(key)) saved.set(key, entry.value);
    // 変えていない状態の入力として残し，取り直したときに setSaved が片付ける
    else entries.set(key, { ...entry, base: entry.value });
  }

  // ── 入力中の表示 ──

  function pruneTyping() {
    typingTimer = null;
    const now = Date.now();
    let next = Infinity;
    for (const [key, users] of typing) {
      for (const [user, until] of users) {
        if (until <= now) users.delete(user);
        else next = Math.min(next, until);
      }
      if (users.size === 0) typing.delete(key);
    }
    if (next !== Infinity) typingTimer = setTimeout(pruneTyping, next - now);
    emit();
  }

  function receiveTyping(key: string, userId: string) {
    const users = typing.get(key) ?? new Map<string, number>();
    users.set(userId, Date.now() + FORM_SHARE_TYPING_MS);
    typing.set(key, users);
    if (!typingTimer) typingTimer = setTimeout(pruneTyping, FORM_SHARE_TYPING_MS);
  }

  function discard(keys: Iterable<string>) {
    for (const key of keys) {
      overwritten.delete(key);
      const entry = entries.get(key);
      if (!entry) continue;
      const stamp = nextStamp(key);
      forget(key);
      // 終わらせるのは自分の入力だけ．ほかの人の入力は，その人の画面に残っていれば残す
      bury(key, stamp, 'discarded', entry.c === clientId ? [entry] : []);
      pendingEntries.delete(key);
      pendingTyping.delete(key);
      pendingCleared.add(key);
    }
    if (composition && !entries.has(composition.key)) composition = null;
    flush();
    emit();
  }

  return {
    clientId,
    getSnapshot: () => snapshot,

    subscribe(listener: (snapshot: SharedFormSnapshot) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** 対象の画面を決める．別の画面（別の選手・試合）に変わったら，前の画面の内容を捨てる */
    open(nextPath: string | null): void {
      if (path === nextPath) return;
      const isFirst = path === null;
      flush();
      path = nextPath;
      if (isFirst) return;
      saved = new Map();
      entries = new Map();
      tombs = new Map();
      composition = null;
      conflicts = new Map();
      acknowledged = new Map();
      observed = new Map();
      relatedConflicts = new Set();
      typing = new Map();
      remoteRevisions = new Map();
      overwritten = new Set();
      enteredAt = new Map();
      confirmedAt = new Map();
      tombConfirmedAt = new Map();
      emit();
    },

    /** 送受信を始める（戻り値で終える．終える前に，たまっている入力を送る） */
    connect(next: SharedFormTransport): () => void {
      transport = next;
      return () => {
        flush();
        transport = null;
        if (resendTimer) clearTimeout(resendTimer);
        resendTimer = null;
        if (typingTimer) clearTimeout(typingTimer);
        typingTimer = null;
        typing = new Map();
      };
    },

    /** ほかの画面から届いた内容を反映する（形の違うもの・別の画面のものは無視する） */
    receive(raw: unknown): void {
      if (!isRecord(raw) || path === null || raw.path !== path) return;
      const { c, u } = raw;
      if (!isId(c) || !isId(u) || c === clientId) return;
      let changed = false;
      // 1 通に入力と保存の知らせが両方入るときは，入力を先に反映する（保存された値を取りこぼさないため）
      for (const entry of readList(raw.entries)) changed = receiveEntry(entry) || changed;
      for (const cleared of readList(raw.cleared)) changed = receiveCleared(cleared) || changed;
      for (const item of readList(raw.dropped)) changed = receiveDropped(item) || changed;
      if (Array.isArray(raw.typing)) {
        for (const key of raw.typing.slice(0, FORM_SHARE_MAX_FIELDS)) {
          if (!isKey(key)) continue;
          receiveTyping(key, u);
          changed = true;
        }
      }
      if (changed) emit();
    },

    /** 今の内容を全部送る（後から開いた人・接続し直した人に渡すため） */
    sendAll,

    /**
     * 保存済みの値を差し替える（取り直したとき）．保存で実現された入力・変えていない入力は片付け，
     * まだ保存していない入力は残す
     * @returns 欄ごと無くなったために消えた，自分の未保存の入力があったか（対戦が削除された等）
     */
    setSaved(next: ReadonlyMap<string, unknown>): boolean {
      saved = new Map(next);
      let lostMine = false;
      for (const [key, entry] of entries) {
        const isGone = !saved.has(key) || isOtherTarget(key, entry.base);
        const isDirty = isDirtyEntry(entry);
        if (!isGone && isDirty && !settled(key, entry.value)) continue;
        if (isGone && isDirty && entry.c === clientId) lostMine = true;
        bury(key, entry, isGone ? 'gone' : 'saved');
        forget(key);
        // まだ送っていない入力が片付いたときは，それより前の入力を表示している人に終わったことを知らせる
        if (pendingEntries.delete(key)) {
          pendingCleared.add(key);
          scheduleSend();
        }
      }
      for (const key of conflicts.keys()) {
        if (!entries.has(key) && !relatedConflicts.has(key)) conflicts.delete(key);
      }
      for (const key of acknowledged.keys()) {
        if (!entries.has(key) && !relatedConflicts.has(key)) acknowledged.delete(key);
      }
      if (composition && !saved.has(composition.key)) composition = null;
      emit();
      return lostMine;
    },

    /**
     * だれかが離れた・接続し直した後に，残っている人が持っていると確かめられなかった入力を片付ける
     * @param since - この時刻（performance.now()）より後に届いた入力は，確かめられたとみなす
     * @param isReadOnly - 見るだけの画面か．編集できる画面では，離れた人の入力も引き継ぐため，
     *   切れていた間にほかの人の保存が済んでいたもの（始めたときの値が今の保存済みの値と違う）だけを片付ける
     */
    dropUnconfirmed(since: number, isReadOnly: boolean): void {
      const dropped: (Stamp & { key: string })[] = [];
      for (const [key, entry] of entries) {
        if (entry.c === clientId || (confirmedAt.get(key) ?? 0) >= since) continue;
        const isObsolete =
          isDirtyEntry(entry) && saved.has(key) && !isSameValue(entry.base, saved.get(key));
        if (!isReadOnly && !isObsolete) continue;
        forget(key);
        dropped.push({ key, n: entry.n, c: entry.c });
      }
      if (isReadOnly) {
        // 残った人が知らない「終わった番号」が残ると，その人の入力をこの画面だけが受け取れなくなる
        for (const key of tombs.keys()) {
          if ((tombConfirmedAt.get(key) ?? 0) < since) tombs.delete(key);
        }
      }
      // 片付ける前にほかの人へ渡しているかもしれないため，知らせる．入力した本人が後で戻ってきたときに
      // 受け取れるよう，終わった番号（tomb）としては覚えない
      if (transport && path !== null && dropped.length > 0) {
        transport.send({ path, c: clientId, u: transport.userId, dropped });
      }
      emit();
    },

    setValue(key: string, value: unknown): void {
      if (composition?.key === key) {
        // 変換中の文字は自分の画面だけに出し，確定してから送る．入力中であることは知らせる
        composition = { ...composition, value };
        pendingTyping.add(key);
        scheduleSend();
        emit();
        return;
      }
      if (isSameValue(readSharedValue(snapshot, key), value) && !changesBase(key, value)) return;
      commit(key, value);
      emit();
    },

    startComposition(key: string): void {
      const value = readSharedValue(snapshot, key);
      composition = { key, startValue: value, startBase: baseOf(key), value };
      emit();
    },

    /** 変換を終える．変換で値が変わっていれば自分の入力とし，変わっていなければ変換中に届いた内容を出す */
    endComposition(key: string): void {
      if (composition?.key !== key) return;
      const { startValue, startBase, value } = composition;
      composition = null;
      if (!isSameValue(startValue, value)) {
        // 変換を始めたときに出ていた入力がそのまま保存されていれば，その値を見て続きを入力したことになる
        const savedNow = saved.get(key);
        commit(key, value, isSameValue(savedNow, startValue) ? savedNow : startBase);
      }
      emit();
    },

    /**
     * 保存に出す，変わっている欄（ほかの人の入力途中の内容も含む）．
     * ほかの画面が「保存された」の知らせより先に入力を受け取れるよう，たまっている入力を送ってから集める
     */
    collectDirty(): SubmittedEntry[] {
      flush();
      return [...entries]
        .filter(([, entry]) => isDirtyEntry(entry))
        .map(([key, { n, c, value }]) => ({ key, n, c, value }));
    },

    /** 保存の API に「変える前の値」として渡す値 */
    expectedValue(key: string): unknown {
      if (acknowledged.has(key)) return acknowledged.get(key);
      const entry = entries.get(key);
      return entry ? entry.base : saved.get(key);
    },

    /** 保存できたことを反映し，ほかの画面にも知らせる */
    markSaved(submitted: readonly SubmittedEntry[]): void {
      for (const { key, value, ...stamp } of submitted) {
        bury(key, stamp, 'saved');
        pendingCleared.add(key);
        overwritten.delete(key);
        const entry = entries.get(key);
        if (!entry) continue;
        const order = compareStamps(entry, stamp);
        if (order >= 0 && isSameValue(entry.value, value)) {
          bury(key, entry, 'saved');
          markEntrySaved(key, entry);
        } else if (order > 0) {
          // 保存の間に続けて入力された．以後は，今保存した値から変えたものとして扱う
          forget(key);
          if (isPlainValue(key)) saved.set(key, value);
          putOwnEntry(key, { ...entry, base: value });
        }
      }
      for (const key of [...relatedConflicts]) forget(key);
      flush();
      emit();
    },

    /**
     * 保存を止めた衝突を記録する．次に保存を押したときは，知らせた値からの変更として保存する
     * @param current - ぶつかった欄 → 今の保存済みの値
     * @param related - current のうち，入力していないのに別の欄の変更に伴ってぶつかった欄
     */
    markConflicts(current: ReadonlyMap<string, unknown>, related: Iterable<string> = []): void {
      conflicts = new Map(current);
      relatedConflicts = new Set(related);
      for (const [key, value] of current) acknowledged.set(key, value);
      emit();
    },

    /**
     * 変えていなかった欄の値を，保存済みの値（base）から変えた自分の入力として残す
     * （ほかの人の保存で変わったが，自分の入力がその欄の元の値を前提にしているとき）
     */
    keepValue(key: string, value: unknown, base: unknown): void {
      putOwnEntry(key, { u: transport?.userId ?? '', value, base });
      scheduleSend();
      emit();
    },

    /** 見えている内容を自分の操作で保存済みの値に戻す（ほかの人の入力途中の内容も含めて元に戻す） */
    revert(key: string): void {
      if (!entries.has(key)) return;
      revert(key);
      emit();
    },

    /** 自分の入力途中の内容を捨てる（ほかの画面からも消す） */
    discard,
    flush,
  };
}

// 選手検索用のローマ字→ひらがな変換．
// IME の厳密な再現ではなく「名前の読みを探せること」を優先している．
// - ヘボン式・訓令式の両方の綴り（shi/si，chi/ti，tsu/tu，fu/hu，ji/zi 等）を受け付ける
// - 入力途中で末尾が子音だけ（yam の m 等）でも，続きうるかなを候補として返す
// - 母音の後の h（ohno 等）は長音として扱う
// 小書きかな（la / xa 等）は名前の検索に要らず，英字名を打ったときに誤って
// 小書きかなに化けるため扱わない．

const VOWELS = ['a', 'i', 'u', 'e', 'o'] as const;

/** 子音（または子音の並び）ごとに a / i / u / e / o の順で対応するかな．null はその組み合わせを扱わない */
const ROWS: Record<string, readonly (string | null)[]> = {
  '': ['あ', 'い', 'う', 'え', 'お'],
  k: ['か', 'き', 'く', 'け', 'こ'],
  s: ['さ', 'し', 'す', 'せ', 'そ'],
  t: ['た', 'ち', 'つ', 'て', 'と'],
  n: ['な', 'に', 'ぬ', 'ね', 'の'],
  h: ['は', 'ひ', 'ふ', 'へ', 'ほ'],
  m: ['ま', 'み', 'む', 'め', 'も'],
  // yi・wu は「い」「う」1 文字になり，y・w だけを打った途中の段階で候補が広がりすぎるため扱わない
  y: ['や', null, 'ゆ', 'いぇ', 'よ'],
  r: ['ら', 'り', 'る', 'れ', 'ろ'],
  w: ['わ', 'うぃ', null, 'うぇ', 'を'],
  g: ['が', 'ぎ', 'ぐ', 'げ', 'ご'],
  z: ['ざ', 'じ', 'ず', 'ぜ', 'ぞ'],
  d: ['だ', 'ぢ', 'づ', 'で', 'ど'],
  b: ['ば', 'び', 'ぶ', 'べ', 'ぼ'],
  p: ['ぱ', 'ぴ', 'ぷ', 'ぺ', 'ぽ'],
  f: ['ふぁ', 'ふぃ', 'ふ', 'ふぇ', 'ふぉ'],
  v: ['ゔぁ', 'ゔぃ', 'ゔ', 'ゔぇ', 'ゔぉ'],
  j: ['じゃ', 'じ', 'じゅ', 'じぇ', 'じょ'],
  sh: ['しゃ', 'し', 'しゅ', 'しぇ', 'しょ'],
  ch: ['ちゃ', 'ち', 'ちゅ', 'ちぇ', 'ちょ'],
  ts: ['つぁ', 'つぃ', 'つ', 'つぇ', 'つぉ'],
  th: ['てゃ', 'てぃ', 'てゅ', 'てぇ', 'てょ'],
  dh: ['でゃ', 'でぃ', 'でゅ', 'でぇ', 'でょ'],
};

/** 拗音（子音 + y + 母音）の 1 文字目になる i 段のかな */
const YOUON_BASES: Record<string, string> = {
  k: 'き', s: 'し', t: 'ち', c: 'ち', n: 'に', h: 'ひ', m: 'み', r: 'り',
  g: 'ぎ', z: 'じ', j: 'じ', d: 'ぢ', b: 'び', p: 'ぴ',
};

const YOUON_SMALL: Record<string, string> = { a: 'ゃ', i: 'ぃ', u: 'ゅ', e: 'ぇ', o: 'ょ' };

const ROMAJI_TABLE: ReadonlyMap<string, string> = buildTable();

/** 表のキーの途中まで（例: k，ky，sh，ts）．入力の末尾がこれなら入力途中とみなす */
const ROMAJI_PREFIXES: ReadonlySet<string> = buildPrefixes();

const VOWEL_SET: ReadonlySet<string> = new Set(VOWELS);

function buildTable(): Map<string, string> {
  const table = new Map<string, string>();
  for (const [consonant, kanas] of Object.entries(ROWS)) {
    VOWELS.forEach((vowel, i) => {
      const kana = kanas[i];
      if (kana) table.set(consonant + vowel, kana);
    });
  }
  for (const [consonant, base] of Object.entries(YOUON_BASES)) {
    for (const vowel of VOWELS) {
      table.set(`${consonant}y${vowel}`, base + YOUON_SMALL[vowel]);
    }
  }
  return table;
}

function buildPrefixes(): Set<string> {
  const prefixes = new Set<string>();
  for (const key of ROMAJI_TABLE.keys()) {
    for (let len = 1; len < key.length; len++) {
      prefixes.add(key.slice(0, len));
    }
  }
  return prefixes;
}

const KANA_BY_VOWEL: readonly [string, string][] = [
  ['a', 'あかさたなはまやらわがざだばぱぁゃゎゕ'],
  ['i', 'いきしちにひみりぎじぢびぴぃゐ'],
  ['u', 'うくすつぬふむゆるぐずづぶぷぅゅゔ'],
  ['e', 'えけせてねへめれげぜでべぺぇゖゑ'],
  ['o', 'おこそとのほもよろをごぞどぼぽぉょ'],
];

/** かなの母音（a / i / u / e / o）．母音を持たない文字（ん・っ・ー・漢字等）は null */
export function kanaVowel(ch: string): string | null {
  // '' はどの文字列にも includes で一致してしまうため，1 文字でない入力は母音なしとして扱う
  if ([...ch].length !== 1) return null;
  for (const [vowel, chars] of KANA_BY_VOWEL) {
    if (chars.includes(ch)) return vowel;
  }
  return null;
}

/**
 * 末尾の入力途中のローマ字（k，ky 等）に続きうるかなを返す
 * @param pending - 末尾の未確定のローマ字
 * @param converted - それより前を変換したかな
 */
function completionsFor(pending: string, converted: string): string[] {
  const completions: string[] = [];
  for (const [key, kana] of ROMAJI_TABLE) {
    if (key.startsWith(pending)) completions.push(kana);
  }
  if (pending === 'n') completions.push('ん');
  // kk・tt 等の促音を打つ途中．先頭のっは名前の読みに無いので候補にしない
  if (pending.length === 1 && converted !== '') completions.push('っ');
  // ohno の h のような長音を打つ途中
  if (pending === 'h' && kanaVowel(converted.slice(-1)) !== null) completions.push('ー');
  return completions;
}

/**
 * 検索キーワードをかなに直した候補を返す
 *
 * 英字はローマ字としてひらがなに直し，それ以外の文字（ひらがな・カタカナ等）は打った通りに残す．
 * 末尾が子音だけの入力途中（例: yam）は，続きうるかなを付けた候補（やま，やみ，…）をすべて返す．
 * ローマ字として読めない英字の並び（例: xyz，英字の名前）を含む場合と，
 * キーワードが MAX_ROMAJI_KEYWORD_LENGTH 文字を超える場合は空配列を返す
 * （呼び出し側は名前との照合だけを行う）．
 * @param keyword - 検索キーワード（大文字小文字は問わない）
 * @returns かなの候補（重複なし．空文字は含まない）
 */
export function romajiToKanaCandidates(keyword: string): string[] {
  const s = keyword.toLowerCase().replace(/\s/g, '');
  if (s.length > MAX_ROMAJI_KEYWORD_LENGTH) return [];
  const ctx: ConvertContext = { results: [], branchBudget: MAX_TOTAL_N_BRANCHES };
  convertFrom(s, 0, '', 0, ctx);
  return [...new Set(ctx.results)].filter((c) => c !== '');
}

/**
 * ローマ字として変換するキーワードの最大文字数．
 * 名前の読み（最大 20 文字）をローマ字で打つには十分な長さで，これを超える入力は名前との照合だけにする
 * （変換と候補ごとの照合のコストを入力の長さで抑えるため）
 */
const MAX_ROMAJI_KEYWORD_LENGTH = 60;

/** 1 つの読み方の中で n の読み分けにより枝分かれする回数の上限 */
const MAX_N_BRANCHES = 3;

/**
 * キーワード全体で n の読み分けにより枝分かれする回数の上限．
 * 1 つの読み方ごとの上限（MAX_N_BRANCHES）だけでは，枝分かれできる位置が多い入力（na の繰り返し等）で
 * 候補が位置の数の 3 乗程度に増える．全体で数えることで候補（読み方）を MAX_TOTAL_N_BRANCHES + 1 本以下に抑える．
 * 枝分かれできる位置が 3 か所以下の通常の名前では，すべての組み合わせ（最大 7 回）を試せる値にしている
 */
const MAX_TOTAL_N_BRANCHES = 8;

type ConvertContext = {
  /** 変換できた読み方の候補 */
  results: string[];
  /** キーワード全体で残っている枝分かれの回数 */
  branchBudget: number;
};

/** n の読み分けで別の読み方を試せるか判定し，試せるなら全体の残り回数を 1 減らす */
function takeBranch(branches: number, ctx: ConvertContext): boolean {
  if (branches >= MAX_N_BRANCHES || ctx.branchBudget <= 0) return false;
  ctx.branchBudget--;
  return true;
}

/**
 * s[start] 以降をかなに直し，読み方の候補を ctx.results に追加する（読めない英字があれば何も追加しない）
 * @param prefix - start より前を変換したかな
 * @param branches - ここまでに n の読み分けで枝分かれした回数
 */
function convertFrom(s: string, start: number, prefix: string, branches: number, ctx: ConvertContext): void {
  let out = prefix;
  let pending = '';
  let i = start;

  while (i < s.length) {
    const ch = s[i];
    const next = s[i + 1];

    if (!/[a-z]/.test(ch)) {
      if (ch === '-') out += 'ー';
      // n' の ' は ん の区切りとして読み終えているので，それ以外の ' は無視する
      else if (ch !== "'") out += ch;
      i++;
      continue;
    }

    // 子音の重ね（kk・tt 等．mm はヘボン式の ん として下で扱う）と，ヘボン式の tch（matcha）は促音
    if ((next === ch && ch !== 'n' && ch !== 'm' && !VOWEL_SET.has(ch)) || (ch === 't' && next === 'c' && s[i + 2] === 'h')) {
      out += 'っ';
      i++;
      continue;
    }

    if (ch === 'n') {
      if (next === undefined) {
        pending = 'n';
        break;
      }
      if (next === "'") {
        out += 'ん';
        i += 2;
        continue;
      }
      // IME と同じく nn は ん として確定させる（kanonn → かのん，kenn → けん，kanna → かんあ）．
      // ヘボン式では kanna（かんな）のように n を重ねずに綴るので，後ろに母音・y が続くときは
      // 1 つ目の n だけを ん にした読み（かんな）も候補にする
      if (next === 'n') {
        const afterNn = s[i + 2];
        if (afterNn !== undefined && (VOWEL_SET.has(afterNn) || afterNn === 'y') && takeBranch(branches, ctx)) {
          convertFrom(s, i + 1, out + 'ん', branches + 1, ctx);
        }
        out += 'ん';
        i += 2;
        continue;
      }
      // 母音・y が続かない n は ん（kenta → けんた）
      if (!VOWEL_SET.has(next) && next !== 'y') {
        out += 'ん';
        i++;
        continue;
      }
      // n + 母音・y は「な行・にゃ行」とも「ん + あ行・や行」とも読める
      // （shinichi → しにち / しんいち，shinya → しにゃ / しんや）ので両方を候補にする
      // 語頭・ん の直後の ん は無いので枝分かれしない
      if (out !== '' && !out.endsWith('ん') && takeBranch(branches, ctx)) {
        convertFrom(s, i + 1, out + 'ん', branches + 1, ctx);
      }
    }

    // ヘボン式では b・m・p の前の ん を m と綴る（namba → なんば，homma → ほんま）
    if (ch === 'm' && (next === 'b' || next === 'm' || next === 'p')) {
      out += 'ん';
      i++;
      continue;
    }

    let matched = false;
    for (let len = 4; len >= 1; len--) {
      const kana = ROMAJI_TABLE.get(s.slice(i, i + len));
      if (kana) {
        out += kana;
        i += len;
        matched = true;
        break;
      }
    }
    if (matched) continue;

    const rest = s.slice(i);
    if (ROMAJI_PREFIXES.has(rest)) {
      pending = rest;
      break;
    }

    // 母音の後の h は長音（ohno → おーの．照合時に おおの・おうの と同じに扱う）
    if (ch === 'h' && kanaVowel(out.slice(-1)) !== null) {
      out += 'ー';
      i++;
      continue;
    }

    return;
  }

  if (pending === '') {
    ctx.results.push(out);
  } else {
    ctx.results.push(...completionsFor(pending, out).map((kana) => out + kana));
  }
}

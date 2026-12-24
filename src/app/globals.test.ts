// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { compile } from 'tailwindcss';
import { describe, expect, test } from 'vitest';

import { RANK_BORDER_COLORS, RANK_COLORS, RANKS, type Rank } from '@/constants/rank';
import { PREFERENCE_MINI_BADGE } from '@/features/match-decision/components/PreferenceSelector';

/**
 * 配色の回帰テスト．色の値そのものは固定せず（調整のたびに壊れるため），
 * 級の色が変わらないこと・読みやすさ・OS の暗い設定に左右されないことだけを確かめる．
 */

const SRC_DIR = path.resolve(__dirname, '..');
const TAILWIND_CSS = readFileSync(
  createRequire(import.meta.url).resolve('tailwindcss/index.css'),
  'utf8',
);
const GLOBALS_CSS = readFileSync(path.join(__dirname, 'globals.css'), 'utf8');

/** 画面側のソース（テストを除く）の，src からの相対パス */
function listSourceFiles(): string[] {
  return readdirSync(SRC_DIR, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
  );
}

/** 実際のビルドと同じ Tailwind で，指定したクラスを含む CSS を作る */
async function buildCss(css: string, classNames: string[]): Promise<string> {
  const compiler = await compile(css, {
    loadStylesheet: async (id, base) => {
      if (id !== 'tailwindcss') throw new Error(`想定外の @import: ${id}`);
      return { path: id, base, content: TAILWIND_CSS };
    },
  });
  return compiler.build(classNames);
}

/** クラスが実際に付ける色（var() をたどった値）を返す．クラスや変数が無ければ失敗させる */
function resolveColor(css: string, className: string): string {
  const property = className.startsWith('bg-')
    ? 'background-color'
    : className.startsWith('border-')
      ? 'border-color'
      : 'color';
  const rule = css.match(new RegExp(`\\.${className} \\{\\s*${property}: ([^;]+);`));
  if (!rule) throw new Error(`${className} の色が CSS に無い`);

  let value = rule[1].trim();
  for (
    let ref = value.match(/^var\((--[\w-]+)\)$/);
    ref;
    ref = value.match(/^var\((--[\w-]+)\)$/)
  ) {
    const declaration = css.match(new RegExp(`${ref[1]}: ([^;]+);`));
    if (!declaration) throw new Error(`${ref[1]} の定義が CSS に無い`);
    value = declaration[1].trim();
  }
  return value;
}

/** #rgb / #rrggbb / oklch() を線形 sRGB にする（Tailwind の既定の色は oklch） */
function toLinearRgb(color: string): number[] {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    return [0, 2, 4].map((i) => {
      const c = parseInt(full.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
  }
  const oklch = color.match(/^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/);
  if (!oklch) throw new Error(`読み取れない色: ${color}`);
  const lightness = Number(oklch[1]) / 100;
  const chroma = Number(oklch[2]);
  const hue = (Number(oklch[3]) * Math.PI) / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => Math.min(1, Math.max(0, c)));
}

/** WCAG 2.x のコントラスト比 */
function contrastRatio(colorA: string, colorB: string): number {
  const [light, dark] = [colorA, colorB]
    .map((color) => {
      const [r, g, b] = toLinearRgb(color);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    })
    .sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe('コントラスト比の計算', () => {
  test('既知の値と一致する', () => {
    expect(contrastRatio('#000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#767676', '#fff')).toBeCloseTo(4.54, 2);
    // oklch(62.8% 0.2577 29.23) は #f00 に当たる
    expect(contrastRatio('oklch(62.8% 0.2577 29.23)', '#fff')).toBeCloseTo(4.0, 1);
  });
});

describe('級の色', () => {
  // サイトの配色を変える前からの級の色（Tailwind の既定のパレットの色名）
  const ORIGINAL_HUES: Record<Rank, string> = {
    A: 'red',
    B: 'orange',
    C: 'yellow',
    D: 'green',
    E: 'cyan',
    F: 'blue',
  };

  test.each(RANKS)('%s級の背景・文字・枠線は，サイトの配色に関係なく元の色のまま', async (rank) => {
    const current = [RANK_COLORS[rank].bg, RANK_COLORS[rank].text, RANK_BORDER_COLORS[rank]];
    const hue = ORIGINAL_HUES[rank];
    const original = [`bg-${hue}-100`, `text-${hue}-700`, `border-${hue}-300`];

    const siteCss = await buildCss(GLOBALS_CSS, current);
    const defaultCss = await buildCss('@import "tailwindcss";', original);

    expect(current.map((c) => resolveColor(siteCss, c))).toEqual(
      original.map((c) => resolveColor(defaultCss, c)),
    );
  });
});

describe('読みやすさ（文字と背景のコントラスト比 4.5:1 以上）', () => {
  test.each([
    // 操作のボタン・バッジ（白文字）
    ['text-white', 'bg-blue-500'],
    ['text-white', 'bg-blue-600'],
    ['text-white', 'bg-green-500'],
    ['text-white', 'bg-green-600'],
    // 勝ち・成功，団体戦
    ['text-green-700', 'bg-green-50'],
    ['text-green-700', 'bg-green-100'],
    ['text-indigo-700', 'bg-indigo-50'],
    ['text-indigo-700', 'bg-indigo-100'],
    // ヘッダーの帯
    ['text-white', 'bg-header'],
    ['text-header-foreground', 'bg-header'],
    // ページの背景に直接載る文字（本文・補助文字・リンク・警告）
    ['text-foreground', 'bg-background'],
    ['text-gray-500', 'bg-background'],
    ['text-blue-600', 'bg-background'],
    ['text-amber-700', 'bg-background'],
    // エラー・削除の文字が載る面（ページの背景，カード・表，淡い面，エラーの枠，選択中の行）
    ['text-red-700', 'bg-background'],
    ['text-red-700', 'bg-white'],
    ['text-red-700', 'bg-gray-50'],
    ['text-red-700', 'bg-gray-100'],
    ['text-red-700', 'bg-red-50'],
    ['text-red-700', 'bg-blue-50'],
    // 補助文字が載る面（カード・表，淡い面，ホバー中の面）
    ['text-gray-500', 'bg-white'],
    ['text-gray-500', 'bg-gray-50'],
    ['text-gray-500', 'bg-gray-100'],
    ['text-gray-500', 'bg-blue-50'],
    // 選手一覧の「ゲスト」（表とホバー中の行）
    ['text-orange-700', 'bg-white'],
    ['text-orange-700', 'bg-gray-50'],
    // 最終変更のリンク（ホバー中の行の上でホバーしたとき）
    ['text-blue-700', 'bg-gray-50'],
    // 出欠の回答で選択中の×
    ['text-gray-900', 'bg-gray-100'],
    // 空の休み枠（枠の面は警告の淡い橙．選択中・入れ替え先は，その上に淡い藍が重なる）
    ['text-amber-700', 'bg-amber-50'],
    ['text-blue-600', 'bg-blue-50'],
    ['text-blue-600', 'bg-amber-50'],
  ])('%s / %s', async (text, bg) => {
    const css = await buildCss(GLOBALS_CSS, [text, bg]);

    expect(contrastRatio(resolveColor(css, text), resolveColor(css, bg))).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  test.each([
    ['赤', 'red'],
    ['橙', 'orange'],
    ['警告の橙', 'amber'],
  ])('画面側の%s（%s）の文字は 700 以上の濃さ', (_, hue) => {
    // hover: は，文字の無い×印のボタン（アイコンの目安は 3:1）で使うため対象外にする
    const paleText = new RegExp(`(?<!hover:)\\btext-${hue}-(?:50|[1-6]00)\\b`);
    const files = listSourceFiles();

    expect(files.length).toBeGreaterThan(0);
    expect(
      files.flatMap((file) =>
        readFileSync(path.join(SRC_DIR, file), 'utf8')
          .split('\n')
          .flatMap((line, i) => (paleText.test(line) ? [`${file}:${i + 1}`] : [])),
      ),
    ).toEqual([]);
  });
});

describe('対戦希望の印の色', () => {
  /** 印が実際に使っているクラスから，地と文字の色を求める */
  async function resolveBadgeColors(className: string) {
    const classNames = className.split(' ');
    const bg = classNames.find((c) => c.startsWith('bg-'));
    const text = classNames.find((c) => c.startsWith('text-'));
    if (!bg || !text) throw new Error(`地か文字の色の指定が無い: ${className}`);
    const css = await buildCss(GLOBALS_CSS, [bg, text]);
    return { bg: resolveColor(css, bg), text: resolveColor(css, text) };
  }

  const badges = Object.values(PREFERENCE_MINI_BADGE);

  test.each(badges)('「$label」は白文字で，地の色とのコントラスト比が 4.5:1 以上', async ({ color }) => {
    const { bg, text } = await resolveBadgeColors(color);

    expect(contrastRatio(text, '#000')).toBeCloseTo(21, 5);
    expect(contrastRatio(text, bg)).toBeGreaterThanOrEqual(4.5);
  });

  test('6 種類の地の色が互いに違う', async () => {
    const colors = await Promise.all(badges.map(({ color }) => resolveBadgeColors(color)));

    expect(new Set(colors.map(({ bg }) => bg)).size).toBe(6);
  });
});

describe('OS の暗い表示の設定', () => {
  test('globals.css は暗い設定で配色を切り替えない', async () => {
    const css = await buildCss(GLOBALS_CSS, []);

    expect(css).not.toMatch(/prefers-color-scheme/);
    expect(css).not.toMatch(/color-scheme:[^;]*dark/);
  });

  test('画面側に dark: の指定が無い（明るい配色だけを前提にしているため，一部だけ暗くなるのを防ぐ）', () => {
    const files = listSourceFiles();

    expect(files.length).toBeGreaterThan(0);
    expect(
      files.filter((file) => /\bdark:[a-z[]/.test(readFileSync(path.join(SRC_DIR, file), 'utf8'))),
    ).toEqual([]);
  });
});

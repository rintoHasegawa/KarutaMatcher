// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { config as proxyConfig } from '../../src/proxy';

// アプリのアイコン（Issue #197）を検証する．
// 仕様: Next.js App Router のファイル規約で src/app/ に favicon.ico（16/32/48px を含む ICO）・
// icon.svg（文字はパスで描き，<text> を使わない）・apple-icon.png（180×180・不透明）を置く．
// 図案は緑の縁・生成りの地の縦長の取り札に「か」．生成物は素材 SVG から scripts/app-icon/generate.mjs で作る．
// generate.mjs は src/ を上書きするため，実リポジトリでは実行せず，一時ディレクトリに写して実行する．

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const APP_DIR = path.join(ROOT, 'src', 'app');
const FAVICON_ICO = path.join(APP_DIR, 'favicon.ico');
const ICON_SVG = path.join(APP_DIR, 'icon.svg');
const APPLE_ICON_PNG = path.join(APP_DIR, 'apple-icon.png');
const FAVICON_16_SVG = path.join(HERE, 'favicon-16.svg');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** PNG の IHDR の色の種類（2 = RGB，6 = RGBA 等） */
const PNG_COLOR_TYPE_RGB = 2;
const PNG_COLOR_TYPE_GRAY = 0;

/** ICO を読み，ヘッダと各エントリ（幅・高さ・格納データ）を返す */
function parseIco(buf) {
  const reserved = buf.readUInt16LE(0);
  const type = buf.readUInt16LE(2);
  const count = buf.readUInt16LE(4);
  const entries = [];
  for (let i = 0; i < count; i++) {
    const base = 6 + 16 * i;
    const width = buf.readUInt8(base) || 256;
    const height = buf.readUInt8(base + 1) || 256;
    const bytes = buf.readUInt32LE(base + 8);
    const offset = buf.readUInt32LE(base + 12);
    entries.push({ width, height, bytes, offset, data: buf.subarray(offset, offset + bytes) });
  }
  return { reserved, type, count, entries };
}

/** PNG の IHDR から幅・高さ・色の種類を読む */
function readPngHeader(buf) {
  return {
    isPng: buf.subarray(0, 8).equals(PNG_SIGNATURE),
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    colorType: buf.readUInt8(25),
  };
}

/** RGB 値が期待色に近いか（ラスタライズ時のにじみを許容する） */
function isNear([r, g, b], hex, tolerance = 40) {
  const er = parseInt(hex.slice(1, 3), 16);
  const eg = parseInt(hex.slice(3, 5), 16);
  const eb = parseInt(hex.slice(5, 7), 16);
  return (
    Math.abs(r - er) <= tolerance && Math.abs(g - eg) <= tolerance && Math.abs(b - eb) <= tolerance
  );
}

async function pixelAt(pngBuf, x, y) {
  const { data, info } = await sharp(pngBuf).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2], info.channels === 4 ? data[i + 3] : 255];
}

const GREEN = '#1f7a43';
const CREAM = '#f3ead2';

describe('favicon.ico', () => {
  const ico = parseIco(readFileSync(FAVICON_ICO));

  test('ICO（アイコン種別）のヘッダを持つ', () => {
    expect(ico.reserved).toBe(0);
    expect(ico.type).toBe(1);
  });

  test('16・32・48px の 3 枚を含む', () => {
    expect(ico.count).toBe(3);
    const sizes = ico.entries.map((e) => [e.width, e.height]);
    expect(sizes).toEqual(
      expect.arrayContaining([
        [16, 16],
        [32, 32],
        [48, 48],
      ]),
    );
  });

  test('各エントリは PNG で，ヘッダの寸法と中身の寸法が一致する', () => {
    for (const entry of ico.entries) {
      expect(entry.offset + entry.bytes).toBeLessThanOrEqual(readFileSync(FAVICON_ICO).length);
      const png = readPngHeader(entry.data);
      expect(png.isPng).toBe(true);
      expect(png.width).toBe(entry.width);
      expect(png.height).toBe(entry.height);
    }
  });

  test('create-next-app 既定の favicon（Vercel の三角）ではない', () => {
    // 差し替え前の src/app/favicon.ico（create-next-app 既定）の SHA-256．
    // HEAD と比べるとコミット後に自分自身と比べることになるため，既定ファイルのハッシュで固定する
    const CREATE_NEXT_APP_FAVICON_SHA256 =
      '2b8ad2d33455a8f736fc3a8ebf8f0bdea8848ad4c0db48a2833bd0f9cd775932';
    const sha256 = createHash('sha256').update(readFileSync(FAVICON_ICO)).digest('hex');
    expect(sha256).not.toBe(CREATE_NEXT_APP_FAVICON_SHA256);
  });

  test('図案が縦長の札: 32px の縁（左右中央の外側）は透明，札の縁は緑，中央付近は生成りの地', async () => {
    const entry = ico.entries.find((e) => e.width === 32);
    // 64 単位の図案を 32px にしたもの: 札は x=4..27，地は x=8..23（icon.svg の座標の半分）
    const outside = await pixelAt(entry.data, 1, 16);
    const border = await pixelAt(entry.data, 5, 16);
    const ground = await pixelAt(entry.data, 9, 6);
    expect(outside[3]).toBe(0);
    expect(isNear(border, GREEN)).toBe(true);
    expect(isNear(ground, CREAM)).toBe(true);
  });
});

describe('icon.svg', () => {
  const svg = readFileSync(ICON_SVG, 'utf-8');

  test('<text> 要素を使わない（フォント非依存）', () => {
    expect(svg).not.toMatch(/<text[\s>]/);
    expect(svg).not.toMatch(/<tspan[\s>]/);
  });

  test('文字をパスで描いている', () => {
    expect(svg).toMatch(/<path[\s\S]*?\sd="[^"]+"/);
  });

  test('viewBox が正方形', () => {
    const m = svg.match(/viewBox="\s*([-\d.]+)\s+([-\d.]+)\s+([\d.]+)\s+([\d.]+)\s*"/);
    expect(m).not.toBeNull();
    expect(Number(m[3])).toBe(Number(m[4]));
  });

  test('緑の縁・生成りの地の色を使う', () => {
    expect(svg.toLowerCase()).toContain(GREEN);
    expect(svg.toLowerCase()).toContain(CREAM);
  });

  test('外部リソースを参照しない（href で画像・フォントを読み込まない）', () => {
    expect(svg).not.toMatch(/(xlink:)?href=/);
    expect(svg).not.toMatch(/@import|@font-face/);
  });

  test('SVG として描画でき，札は縦長（不透明部分の外接矩形の高さ > 幅）', async () => {
    const { data, info } = await sharp(Buffer.from(svg))
      .resize(64, 64)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let minX = info.width;
    let maxX = -1;
    let minY = info.height;
    let maxY = -1;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (data[(y * info.width + x) * 4 + 3] > 128) {
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }
    }
    expect(maxY - minY).toBeGreaterThan(maxX - minX);
  });
});

describe('apple-icon.png', () => {
  const buf = readFileSync(APPLE_ICON_PNG);

  test('180×180 の PNG', () => {
    const png = readPngHeader(buf);
    expect(png.isPng).toBe(true);
    expect(png.width).toBe(180);
    expect(png.height).toBe(180);
  });

  test('アルファチャンネルを持たない（不透明）', async () => {
    const png = readPngHeader(buf);
    expect([PNG_COLOR_TYPE_RGB, PNG_COLOR_TYPE_GRAY]).toContain(png.colorType);
    const meta = await sharp(buf).metadata();
    expect(meta.hasAlpha).toBe(false);
  });

  test('四隅が黒くない（透過を黒くされた跡が無い）', async () => {
    for (const [x, y] of [
      [0, 0],
      [179, 0],
      [0, 179],
      [179, 179],
    ]) {
      const [r, g, b] = await pixelAt(buf, x, y);
      expect(r + g + b).toBeGreaterThan(600);
    }
  });

  test('札の緑の縁と生成りの地が描かれている', async () => {
    const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
    let green = 0;
    let cream = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      const rgb = [data[i], data[i + 1], data[i + 2]];
      if (isNear(rgb, GREEN, 10)) green++;
      if (isNear(rgb, CREAM, 6)) cream++;
    }
    expect(green).toBeGreaterThan(500);
    expect(cream).toBeGreaterThan(500);
  });
});

describe('generate.mjs（一時ディレクトリで実行）', () => {
  let tmp;
  let run;

  beforeAll(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'app-icon-'));
    mkdirSync(path.join(tmp, 'scripts', 'app-icon'), { recursive: true });
    mkdirSync(path.join(tmp, 'src', 'app'), { recursive: true });
    copyFileSync(
      path.join(HERE, 'generate.mjs'),
      path.join(tmp, 'scripts', 'app-icon', 'generate.mjs'),
    );
    copyFileSync(FAVICON_16_SVG, path.join(tmp, 'scripts', 'app-icon', 'favicon-16.svg'));
    copyFileSync(ICON_SVG, path.join(tmp, 'src', 'app', 'icon.svg'));
    // sharp を解決するため，リポジトリの node_modules を参照させる
    symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
    run = spawnSync(process.execPath, [path.join(tmp, 'scripts', 'app-icon', 'generate.mjs')], {
      cwd: tmp,
      encoding: 'utf-8',
    });
  }, 60000);

  afterAll(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  test('正常終了し，favicon.ico と apple-icon.png を書き出す', () => {
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(() => readFileSync(path.join(tmp, 'src', 'app', 'favicon.ico'))).not.toThrow();
    expect(() => readFileSync(path.join(tmp, 'src', 'app', 'apple-icon.png'))).not.toThrow();
  });

  test('生成した favicon.ico が 16/32/48px の PNG 入り ICO になる', () => {
    const ico = parseIco(readFileSync(path.join(tmp, 'src', 'app', 'favicon.ico')));
    expect(ico.type).toBe(1);
    expect(ico.entries.map((e) => e.width).sort((a, b) => a - b)).toEqual([16, 32, 48]);
    for (const e of ico.entries) expect(readPngHeader(e.data).isPng).toBe(true);
  });

  test('生成した apple-icon.png が 180×180 で不透明', async () => {
    const meta = await sharp(
      readFileSync(path.join(tmp, 'src', 'app', 'apple-icon.png')),
    ).metadata();
    expect([meta.width, meta.height]).toEqual([180, 180]);
    expect(meta.hasAlpha).toBe(false);
  });

  test('リポジトリの生成物が素材 SVG から作り直したものと（画素単位で）一致する', async () => {
    const decode = async (b) => (await sharp(b).ensureAlpha().raw().toBuffer()).toString('base64');

    const regenApple = readFileSync(path.join(tmp, 'src', 'app', 'apple-icon.png'));
    expect(await decode(regenApple)).toBe(await decode(readFileSync(APPLE_ICON_PNG)));

    const regenIco = parseIco(readFileSync(path.join(tmp, 'src', 'app', 'favicon.ico')));
    const committedIco = parseIco(readFileSync(FAVICON_ICO));
    for (const size of [16, 32, 48]) {
      const a = regenIco.entries.find((e) => e.width === size);
      const b = committedIco.entries.find((e) => e.width === size);
      expect(await decode(a.data)).toBe(await decode(b.data));
    }
  });
});

describe('proxy の matcher', () => {
  // アイコンはログイン前（/login 等）のタブにも出るため，認証の proxy を通さずに配信されるべき
  const matchers = proxyConfig.matcher.map((m) => new RegExp(`^${m}$`));

  test.each(['/favicon.ico', '/icon.svg', '/apple-icon.png'])(
    '%s は proxy の対象外',
    (pathname) => {
      expect(matchers.some((re) => re.test(pathname))).toBe(false);
    },
  );

  test('通常のページは proxy の対象（matcher の解釈の確認）', () => {
    expect(matchers.some((re) => re.test('/login'))).toBe(true);
  });
});

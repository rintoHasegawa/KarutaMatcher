// アプリのアイコン（ブラウザのタブ・ホーム画面）を素材の SVG から作る（Issue #197）．
//
// 使い方（リポジトリ直下で）: node scripts/app-icon/generate.mjs
//
// 素材（手で編集するのはこの 2 つだけ）:
//   src/app/icon.svg                  元の図案．Next.js がそのまま <link rel="icon"> として配信する
//   scripts/app-icon/favicon-16.svg   16px 用に描き直した図案（icon.svg を 16px に縮めると文字がつぶれるため）
// 生成物（このスクリプトで上書きする．手で編集しない）:
//   src/app/favicon.ico               16px（favicon-16.svg）・32px・48px（icon.svg）を PNG で格納した ICO
//   src/app/apple-icon.png            180×180．icon.svg を不透明な背景に載せたもの（iOS は透過部分を黒くするため）
//
// 「か」の字形は Noto Sans JP Bold（SIL Open Font License 1.1）の輪郭を取り出して icon.svg に埋め込んだ．
// 字形を取り出し直すときは，opentype.js で Noto Sans JP Bold を読み込み，charToGlyph('か').getPath(0, 0, 1000) の
// toPathData() を icon.svg の path の d に入れ，transform で札の中央（幅 30 単位）に収める（opentype.js はリポジトリの依存にしていない）．
//
// 画像の変換には sharp を使う（next の依存として node_modules に入っているため，依存は追加していない）．
// sharp は ICO を書けないので，ICO の入れ物はこのスクリプトで組み立てる．
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ICON_SVG = path.join(ROOT, 'src/app/icon.svg');
const FAVICON_16_SVG = path.join(ROOT, 'scripts/app-icon/favicon-16.svg');
const FAVICON_ICO = path.join(ROOT, 'src/app/favicon.ico');
const APPLE_ICON_PNG = path.join(ROOT, 'src/app/apple-icon.png');

const APPLE_ICON_SIZE = 180;
/** apple-icon で札を描く高さ（残りは余白．iOS が角を丸めても札が欠けないようにする） */
const APPLE_CARD_HEIGHT = 140;
/** apple-icon の背景色（札の地より少し明るい生成り） */
const APPLE_BACKGROUND = '#fbf8ee';

/** SVG（正方形の viewBox）を size×size の PNG に描く */
async function renderSvg(svgPath, size) {
  const svg = fs.readFileSync(svgPath);
  const { width } = await sharp(svg).metadata();
  // density は 72 が等倍．目的の大きさで直接ラスタライズする（縮小によるにじみを避ける）
  return sharp(svg, { density: (72 * size) / width })
    .resize(size, size)
    .png()
    .toBuffer();
}

/** PNG を格納した ICO を組み立てる（Windows Vista 以降・主要ブラウザが対応する形式） */
function buildIco(images) {
  const HEADER_SIZE = 6;
  const ENTRY_SIZE = 16;
  const header = Buffer.alloc(HEADER_SIZE);
  header.writeUInt16LE(0, 0); // 予約
  header.writeUInt16LE(1, 2); // 種類: 1 = アイコン
  header.writeUInt16LE(images.length, 4);

  let offset = HEADER_SIZE + ENTRY_SIZE * images.length;
  const entries = images.map(({ size, png }) => {
    const entry = Buffer.alloc(ENTRY_SIZE);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // 幅（256 は 0 と書く）
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // 高さ
    entry.writeUInt8(0, 2); // パレット色数
    entry.writeUInt8(0, 3); // 予約
    entry.writeUInt16LE(1, 4); // カラープレーン
    entry.writeUInt16LE(32, 6); // ビット深度
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map(({ png }) => png)]);
}

async function generateFavicon() {
  const images = [
    { size: 16, png: await renderSvg(FAVICON_16_SVG, 16) },
    { size: 32, png: await renderSvg(ICON_SVG, 32) },
    { size: 48, png: await renderSvg(ICON_SVG, 48) },
  ];
  fs.writeFileSync(FAVICON_ICO, buildIco(images));
}

async function generateAppleIcon() {
  // icon.svg は正方形の中に縦長の札を描いているので，札の高さ = 描画サイズになる
  const card = await renderSvg(ICON_SVG, APPLE_CARD_HEIGHT);
  const margin = Math.round((APPLE_ICON_SIZE - APPLE_CARD_HEIGHT) / 2);
  await sharp({
    create: {
      width: APPLE_ICON_SIZE,
      height: APPLE_ICON_SIZE,
      channels: 3,
      background: APPLE_BACKGROUND,
    },
  })
    .composite([{ input: card, left: margin, top: margin }])
    .removeAlpha()
    .png()
    .toFile(APPLE_ICON_PNG);
}

await generateFavicon();
await generateAppleIcon();
console.log(
  `生成しました: ${path.relative(ROOT, FAVICON_ICO)}, ${path.relative(ROOT, APPLE_ICON_PNG)}`,
);

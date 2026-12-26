// ホーム画面用のアイコン（PNG）を src/app/icon.svg から作る．
// 使い方（リポジトリ直下で）: node apps/personal/scripts/generate-icons.mjs
// sharp は next の依存として node_modules に入っているものを使う（scripts/app-icon/generate.mjs と同じ）．
import fs from 'node:fs';
import path from 'node:path';

import sharp from 'sharp';

const APP_ROOT = path.resolve(import.meta.dirname, '..');
const SOURCE = fs.readFileSync(path.join(APP_ROOT, 'src/app/icon.svg'));
const SOURCE_SIZE = 96;

const OUTPUTS = [
  { file: 'src/app/apple-icon.png', size: 180 },
  { file: 'public/icon-192.png', size: 192 },
  { file: 'public/icon-512.png', size: 512 },
];

for (const { file, size } of OUTPUTS) {
  await sharp(SOURCE, { density: (72 * size) / SOURCE_SIZE })
    .resize(size, size)
    .flatten({ background: '#1f5a3a' })
    .png()
    .toFile(path.join(APP_ROOT, file));
  console.log(`${file} (${size}x${size})`);
}

/** CSV の 1 マス．数値は数値のまま，null は空欄で出力する */
export type CsvCell = string | number | null;

/** 無いと Excel が UTF-8 と認識せず文字化けする */
const UTF8_BOM = '\uFEFF';
const LINE_BREAK = '\r\n';

/** 表計算ソフトが数式として実行しうる先頭の文字 */
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTE = /[",\r\n]/;

function formatCell(cell: CsvCell): string {
  if (cell === null) return '';
  // 数値は利用者が自由に入力した文字列ではないので，負の数もそのまま出す
  if (typeof cell === 'number') return String(cell);
  // 選手名・備考等に書かれた数式を，開いた人の表計算ソフトで実行させない（先頭に ' を付けて文字列にする）
  const safe = FORMULA_START.test(cell) ? `'${cell}` : cell;
  return NEEDS_QUOTE.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/**
 * Excel でそのまま開ける CSV（UTF-8 BOM 付き・CRLF）を組み立てる
 * @param header - 見出しの行
 * @param rows - データの行（列の順は見出しに合わせる）
 */
export function buildCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const lines = [header, ...rows].map((row) => row.map(formatCell).join(',') + LINE_BREAK);
  return UTF8_BOM + lines.join('');
}

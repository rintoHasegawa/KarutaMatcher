/** 1 つの区切り文字で表を読む（引用符で囲んだマスの中の区切り・改行・"" に対応する） */
function parseWithDelimiter(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows;
}

/**
 * Excel・スプレッドシートから貼り付けた表，または CSV を，行ごとのマスの配列にする．
 * タブで区切られたマスがあればタブ区切り，無ければカンマ区切りとして読む．空の行もそのまま返す
 */
export function parseTableText(text: string): string[][] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const byTab = parseWithDelimiter(normalized, '\t');
  return byTab.some((row) => row.length > 1) ? byTab : parseWithDelimiter(normalized, ',');
}

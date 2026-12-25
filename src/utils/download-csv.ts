/**
 * CSV をファイルとしてダウンロードさせる（ブラウザ専用）
 * @param fileName - 拡張子を含むファイル名
 * @param csv - `buildCsv` で組み立てた CSV
 */
export function downloadCsv(fileName: string, csv: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  // 文書に入っていないリンクの click では保存が始まらないブラウザがある
  document.body.appendChild(link);
  link.click();
  link.remove();
  // すぐに破棄すると，保存が始まる前に URL が無効になるブラウザがある
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

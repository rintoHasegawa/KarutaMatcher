/** 日付も試合番号も分からないときの，大きな表示の見出し */
export const PAIRING_DISPLAY_FALLBACK_HEADING = '対戦の組み合わせ';

/** まとまり（団体戦・個人戦・休み）の間の余白を，行数に換算した値（PairingDisplayDialog の gap と合わせる） */
export const PAIRING_DISPLAY_BLOCK_GAP_ROWS = 0.4;

/** 大きな表示の列数と字の大きさの段階 */
export type PairingDisplayLayout = {
  /** ペアを並べる列の数 */
  columns: number;
  /** 1280×720 の画面でスクロールせずに収まる行数 */
  maxRows: number;
  /** 見出し・休みの 1 行に収まる全角の文字数 */
  charsPerLine: number;
  /** 画面の幅が足りるとき（lg 以上）の列数と字の大きさ */
  className: string;
};

/**
 * 大きな表示の段階（字の大きい順）．
 * 字の大きさは画面の高さ・幅に比例させるため，1280×720 で収まる組数は，同じ縦横比かそれに近いより大きな画面でも収まる．
 * vw の値は，8 文字の名前どうしのペア（約 18.6 文字分の幅）が 1 列に折り返さずに入るように決めている
 */
export const PAIRING_DISPLAY_LAYOUTS: readonly PairingDisplayLayout[] = [
  {
    columns: 1,
    maxRows: 7.5,
    charsPerLine: 22,
    className: 'lg:[--pair-columns:1] lg:text-[length:max(1.125rem,min(7.5vh,4.2vw))]',
  },
  {
    columns: 2,
    maxRows: 13,
    charsPerLine: 37,
    className: 'lg:[--pair-columns:2] lg:text-[length:max(1.125rem,min(4.4vh,2.45vw))]',
  },
  // 団体戦の見出しや端数の行で縦に伸びるときに，3 列にするより大きな字で見せる
  {
    columns: 2,
    maxRows: 17,
    charsPerLine: 48,
    className: 'lg:[--pair-columns:2] lg:text-[length:max(1.125rem,min(3.4vh,1.9vw))]',
  },
  {
    columns: 3,
    maxRows: 20,
    charsPerLine: 56,
    className: 'lg:[--pair-columns:3] lg:text-[length:max(1.125rem,min(2.9vh,1.6vw))]',
  },
];

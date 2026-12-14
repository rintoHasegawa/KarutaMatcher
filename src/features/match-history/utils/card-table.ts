/**
 * 640px（sm）未満で対戦ペアの表をペアごとのカードとして見せるための共通クラス（Issue #154・#165）．
 *
 * 表とカードを別々に描画すると入力欄・id・label が二重になるため，要素は 1 組だけ置き，
 * max-sm: の表示切り替え（table/tr/td を block・flex にする）で見た目だけを変える．
 * sm 以上では max-sm: のクラスは効かないので，表の見た目は各コンポーネントの sm: 側のクラスで決まる．
 * table には max-sm:block，colgroup・thead には max-sm:hidden を各コンポーネントで付ける．
 */

/** tbody: カードを縦に並べる */
export const CARD_TABLE_BODY_CLASS = 'max-sm:flex max-sm:flex-col max-sm:gap-3';

/** tr: 1 組を 1 枚のカードにし，td を縦に並べる（並び順は各 td の max-sm:order-* で決める） */
export const CARD_TABLE_ROW_CLASS =
  'max-sm:flex max-sm:flex-col max-sm:gap-2 max-sm:rounded-lg max-sm:border max-sm:border-gray-200 max-sm:bg-white max-sm:p-3';

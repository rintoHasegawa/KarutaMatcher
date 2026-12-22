import type { MouseEvent } from 'react';

/**
 * 並べ方ごとのクラス（Tailwind がクラス名を拾えるよう，組み立てずに書き切る）．
 * stacked はペアのカードの横に縦に積む（対戦決定画面），inline は行の中に横に並べる（試合の編集画面）
 */
const LAYOUT_CLASSES = {
  stacked: {
    container: 'flex shrink-0 flex-col gap-0.5',
    swap: 'rounded px-1.5 py-0.5 text-xs text-blue-600 hover:bg-blue-50 disabled:text-gray-300',
    remove: 'rounded px-1.5 py-0.5 text-xs text-gray-600 hover:bg-gray-100 disabled:text-gray-300',
  },
  inline: {
    container: 'flex flex-wrap gap-1',
    swap: 'rounded px-2 py-0.5 text-xs text-blue-600 hover:bg-blue-50 disabled:text-gray-300',
    remove: 'rounded px-2 py-0.5 text-xs text-gray-600 hover:bg-gray-100 disabled:text-gray-300',
  },
} as const;

type TeamPairActionsProps = {
  layout: keyof typeof LAYOUT_CLASSES;
  disabled: boolean;
  onSwapSides: () => void;
  onRemove: () => void;
  /**
   * クリックを親に伝えない（対戦決定画面のペアのカードはクリックで選手を選ぶため，ボタンの操作で選ばれないようにする）
   */
  stopPropagation?: boolean;
};

/** 団体戦に入っているペアの操作（「左右を入れ替え」「団体戦から外す」） */
export function TeamPairActions({ layout, disabled, onSwapSides, onRemove, stopPropagation = false }: TeamPairActionsProps) {
  const classes = LAYOUT_CLASSES[layout];
  const handle = (action: () => void) => (e: MouseEvent) => {
    if (stopPropagation) e.stopPropagation();
    action();
  };
  return (
    <span className={classes.container}>
      <button type="button" onClick={handle(onSwapSides)} disabled={disabled} className={classes.swap}>
        左右を入れ替え
      </button>
      <button type="button" onClick={handle(onRemove)} disabled={disabled} className={classes.remove}>
        団体戦から外す
      </button>
    </span>
  );
}

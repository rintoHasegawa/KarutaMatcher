import type { ReactNode } from 'react';

/** PairCheckList の 1 行 */
export type PairCheckItem = {
  /** React の key（ペアの添字や対戦 ID） */
  key: string | number;
  /** チェックボックスの右に出すペアの表示（選手名など） */
  label: ReactNode;
  checked: boolean;
  onToggle: () => void;
};

/**
 * チェックボックスでペアを選ぶ一覧（団体戦の作成・ペアの追加・変更で使う）．
 * 対戦決定画面（ペアは添字）と試合の編集画面（ペアは対戦 ID）で同じ見た目にするため，行の中身は呼び出し側が渡す
 */
export function PairCheckList({ items }: { items: PairCheckItem[] }) {
  return (
    <ul className="space-y-1 text-sm">
      {items.map((item) => (
        <li key={item.key}>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={item.checked} onChange={item.onToggle} />
            {item.label}
          </label>
        </li>
      ))}
    </ul>
  );
}
